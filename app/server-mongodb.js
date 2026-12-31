require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const express = require("express");
const cors = require("cors");
const axios = require("axios");
const mongoose = require("mongoose");
const path = require("path");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const geoip = require("geoip-lite");
const Block = require("./models/Block");
const Transaction = require("./models/Transaction");
const Stats = require("./models/Stats");
const { parseRequest, walletHistory } = require("./walletHistory");

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://localhost:27017/s256explorer";
const TRUST_PROXY = process.env.TRUST_PROXY
  ? /^\d+$/.test(process.env.TRUST_PROXY)
    ? Number.parseInt(process.env.TRUST_PROXY, 10)
    : process.env.TRUST_PROXY
  : require("./trustedProxies");
const CORS_ORIGINS = process.env.CORS_ORIGINS;
const MAX_RECENT_BLOCKS = 100;
const MAX_RECENT_TXS = 100;
const MAX_SEARCH_QUERY_LENGTH = 128;
const MAX_ADDRESS_TX_LIMIT = 100;
const MAX_STATS_HOURS = 24 * 30;
const MAX_CHART_DAYS = 365;

// S256 RPC configuration
const RPC_USER = process.env.RPC_USER || "user";
const RPC_PASSWORD = process.env.RPC_PASSWORD || "password";
const RPC_HOST = process.env.RPC_HOST || "127.0.0.1";
const RPC_PORT = process.env.RPC_PORT || "25332";
const RPC_URL = `http://${RPC_USER}:${RPC_PASSWORD}@${RPC_HOST}:${RPC_PORT}`;

if (
  process.env.NODE_ENV === "production" &&
  (RPC_USER === "user" || RPC_PASSWORD === "password")
) {
  console.warn(
    "Warning: RPC default credentials detected. Set RPC_USER and RPC_PASSWORD in production.",
  );
}

// RPC helper function
async function rpcCall(method, params = []) {
  try {
    const response = await axios.post(
      RPC_URL,
      {
        jsonrpc: "1.0",
        id: "explorer",
        method: method,
        params: params,
      },
      {
        headers: {
          "Content-Type": "application/json",
        },
        timeout: 10000,
      },
    );
    return response.data.result;
  } catch (error) {
    console.error(`RPC Error (${method}):`, error.message);
    if (error.response) {
      throw new Error("Upstream RPC error");
    }
    if (error.code === "ECONNABORTED") {
      throw new Error("RPC request timed out");
    }
    throw new Error("RPC request failed");
  }
}

// The rate limiters count visitors, not nginx or Cloudflare (trustedProxies.js)
app.set("trust proxy", TRUST_PROXY);

// Security Middleware
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // No inline scripts, inline handlers or eval: pages load their code from
        // /js/*.js and handle clicks through data-action (js/actions.js).
        scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
        scriptSrcAttr: ["'none'"],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://cdn.jsdelivr.net",
          "https://fonts.googleapis.com",
          "https://unpkg.com",
        ],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: [
          "'self'",
          "https://cdn.jsdelivr.net",
          "https://unpkg.com",
          "https://*.openstreetmap.org",
          "https://*.basemaps.cartocdn.com",
          "https://api.qrserver.com",
        ],
        fontSrc: ["'self'", "https://cdn.jsdelivr.net", "https://fonts.gstatic.com"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'"],
        frameSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: "same-origin" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
    noSniff: true,
    xssFilter: true,
    hidePoweredBy: true,
  }),
);

// Additional security headers
app.use((req, res, next) => {
  res.setHeader(
    "Permissions-Policy",
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  );
  next();
});

// Rate Limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 1000, // Limit each IP to 1000 requests per windowMs (increased for browsing)
  message: "Too many requests from this IP, please try again later.",
  standardHeaders: true,
  legacyHeaders: false,
});

const searchLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  limit: 20, // Limit searches to 20 per minute
  message: "Too many search requests, please slow down.",
});

const walletLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  limit: 60, // a wallet refresh needs one to three requests
  message: "Too many wallet requests, please slow down.",
});

// Apply rate limiting to API routes
app.use("/api/", apiLimiter);

// Block access to sensitive files
app.use((req, res, next) => {
  const blockedFiles = [
    ".env",
    "package.json",
    "package-lock.json",
    ".git",
    "node_modules",
    "sync.js",
    "server-mongodb.js",
    "ecosystem.config.js",
    "models",
    "server.js", // the old simple server, not used in production
    ".bak", // backup copies
    ".mapbackup",
    ".log",
  ];

  const requestedPath = req.path.toLowerCase();
  const isBlocked = blockedFiles.some((file) =>
    requestedPath.includes(file.toLowerCase()),
  );

  if (isBlocked) {
    return res.status(403).send("Access denied");
  }
  next();
});

// Middleware
if (CORS_ORIGINS) {
  const allowedOrigins = CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error("Not allowed by CORS"));
      },
    }),
  );
} else {
  // Keep API publicly available by default.
  app.use(cors());
}
app.use(express.json({ limit: "10mb" }));

// Only the site/ folder is ever served (pages, css, js, images). Server code,
// models, .env and everything else stay outside it.
const SITE_DIR = path.join(__dirname, "..", "site");

// Old asset URLs (cached pages, external hotlinks) keep working after the move
// into css/, js/, img/ and vendor/.
const LEGACY_ASSETS = {
  "/styles.css": "css/styles.css",
  "/theme.css": "css/theme.css",
  "/script.js": "js/script.js",
  "/favicon.ico": "img/favicon.ico",
  "/static/leaflet.js": "vendor/leaflet/leaflet.js",
  "/static/leaflet.css": "vendor/leaflet/leaflet.css",
  "/static/favicon.ico": "img/favicon.ico",
  "/static/images/og-explorer-2026.png": "img/og-explorer-2026.png",
  "/static/images/s256_logo_200x200.png": "img/s256_logo_200x200.png",
  "/public/s256_brand.png": "img/s256_brand.png",
  "/public/COIN_SUPPLY": "data/COIN_SUPPLY",
  // crawler files (robots, llms, sitemap) live in static/ but are requested from the root
  "/robots.txt": "static/robots.txt",
  "/llms.txt": "static/llms.txt",
  "/sitemap.xml": "static/sitemap.xml",
};
for (const [url, file] of Object.entries(LEGACY_ASSETS)) {
  app.get(url, (req, res) => res.sendFile(path.join(SITE_DIR, file)));
}

// The home page reads /COIN_SUPPLY.txt (plain text).
app.get("/COIN_SUPPLY.txt", (req, res) => {
  res.type("text/plain").sendFile(path.join(SITE_DIR, "data", "COIN_SUPPLY"));
});

app.use(
  express.static(SITE_DIR, {
    dotfiles: "deny", // Block all dotfiles (.env, .git, etc.)
    index: ["index.html"],
  }),
);

// Connect to MongoDB
mongoose
  .connect(MONGODB_URI)
  .then(() => {
    console.log("✅ Connected to MongoDB");
  })
  .catch((err) => {
    console.error("❌ MongoDB connection error:", err);
    process.exit(1);
  });

// API Routes

// Get blockchain info
app.get("/api/blockchain-info", async (req, res) => {
  try {
    // Get latest stats
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });

    if (!latestStats) {
      return res
        .status(503)
        .json({ error: "Sync service not running or no data available" });
    }

    // Next-block difficulty straight from the node (LWMA retargets every block).
    // Optional: if the node is unreachable the rest of the response still works.
    let nextDifficulty = null;
    let nextBase = null;
    try {
      const mining = await rpcCall("getmininginfo");
      if (mining && mining.next) {
        nextDifficulty = mining.next.difficulty;
        nextBase = mining.difficulty;
      }
    } catch (e) {
      /* ignore */
    }

    res.json({
      blocks: latestStats.blocks,
      difficulty: latestStats.difficulty,
      chainwork: latestStats.chainwork,
      connections: latestStats.connections,
      networkhashps: latestStats.networkhashps,
      nextDifficulty,
      nextBase,
    });
  } catch (error) {
    console.error("Error getting blockchain info:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get recent blocks
app.get("/api/blocks/recent{/:count}", async (req, res) => {
  try {
    const requestedCount = Number.parseInt(req.params.count || "10", 10);
    const count = Number.isFinite(requestedCount)
      ? Math.min(Math.max(requestedCount, 1), MAX_RECENT_BLOCKS)
      : 10;
    const requestedPage = Number.parseInt(req.query.page || "1", 10);
    const page = Number.isFinite(requestedPage)
      ? Math.max(requestedPage, 1)
      : 1;
    const skip = (page - 1) * count;

    const blocks = await Block.find({ isOrphan: false })
      .sort({ height: -1 })
      .skip(skip)
      .limit(count)
      .select("height hash time nTx size difficulty confirmations isOrphan")
      .lean();

    // Calculate confirmations dynamically for each block
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (latestStats) {
      blocks.forEach((block) => {
        block.confirmations = latestStats.blocks - block.height + 1;
      });
    }

    res.json(blocks);
  } catch (error) {
    console.error("Error getting recent blocks:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get recent transactions
app.get("/api/transactions/recent{/:count}", async (req, res) => {
  try {
    const requestedCount = Number.parseInt(req.params.count || "20", 10);
    const count = Number.isFinite(requestedCount)
      ? Math.min(Math.max(requestedCount, 1), MAX_RECENT_TXS)
      : 20;
    const requestedPage = Number.parseInt(req.query.page || "1", 10);
    const page = Number.isFinite(requestedPage)
      ? Math.max(requestedPage, 1)
      : 1;
    const skip = (page - 1) * count;

    const transactions = await Transaction.find({ isOrphan: false })
      .sort({ blockheight: -1, _id: -1 })
      .skip(skip)
      .limit(count)
      .select(
        "txid blockhash blockheight time blocktime size vsize vin vout isOrphan",
      )
      .lean();

    // Calculate confirmations and get block times
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    const currentHeight = latestStats ? latestStats.blocks : 0;

    // Get block times for transactions missing time field
    const blockHeights = [
      ...new Set(
        transactions.map((tx) => tx.blockheight).filter((h) => h !== undefined),
      ),
    ];
    const blocks = await Block.find({ height: { $in: blockHeights } })
      .select("height time")
      .lean();
    const blockTimeMap = new Map(blocks.map((b) => [b.height, b.time]));

    // Enrich transactions
    const enrichedTxs = transactions.map((tx) => {
      const enriched = { ...tx };

      // Add confirmations
      if (currentHeight && tx.blockheight !== undefined) {
        enriched.confirmations = currentHeight - tx.blockheight + 1;
      }

      // Add block time if missing
      if (!tx.time && !tx.blocktime && tx.blockheight) {
        enriched.time = blockTimeMap.get(tx.blockheight);
      }

      // Calculate total output value
      enriched.totalOutput = tx.vout
        ? tx.vout.reduce((sum, out) => sum + (out.value || 0), 0)
        : 0;

      // Check if coinbase
      enriched.isCoinbase = tx.vin && tx.vin.length > 0 && tx.vin[0].coinbase;

      return enriched;
    });

    res.json(enrichedTxs);
  } catch (error) {
    console.error("Error getting recent transactions:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get block by hash or height
app.get("/api/block/:hashOrHeight", async (req, res) => {
  try {
    const input = req.params.hashOrHeight;
    let block;

    // Check if input is a number (height) or hash
    if (/^\d+$/.test(input)) {
      block = await Block.findOne({
        height: Number.parseInt(input, 10),
      }).lean();
    } else {
      block = await Block.findOne({ hash: input }).lean();
    }

    if (!block) {
      return res.status(404).json({ error: "Block not found" });
    }

    // Calculate confirmations dynamically
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (latestStats) {
      block.confirmations = latestStats.blocks - block.height + 1;
    }

    // Populate transaction details if requested
    if (req.query.verbose === "true") {
      const transactions = await Transaction.find({
        txid: { $in: block.tx },
      }).lean();

      // Enrich transactions with block time if missing
      const enrichedTransactions = transactions.map((tx) => {
        if (tx.time || tx.blocktime) {
          return tx;
        }
        return {
          ...tx,
          time: block.time,
          blocktime: block.time,
        };
      });

      block.tx = enrichedTransactions;
    }

    res.json(block);
  } catch (error) {
    console.error("Error getting block:", error);
    res.status(500).json({ error: error.message });
  }
});

// A transaction the node has accepted but no block holds yet (e.g. a faucet
// payment a few seconds old). The database only has mined transactions, so
// ask the node's mempool. Returns null when the node does not know the txid,
// when it is malformed, or when the node cannot be reached.
const TXID_RE = /^[a-fA-F0-9]{64}$/;
async function findMempoolTx(txid) {
  if (!TXID_RE.test(txid)) return null;
  try {
    const entry = await rpcCall("getmempoolentry", [txid]);
    if (!entry) return null;
    const raw = await rpcCall("getrawtransaction", [txid, true]);
    if (!raw) return null;
    return {
      ...raw,
      mempool: true,
      confirmations: 0,
      time: entry.time,
      fees: entry.fees,
    };
  } catch (err) {
    // "Upstream RPC error" = the node answered: not in the mempool (or mined
    // in between). Anything else is logged by rpcCall already.
    return null;
  }
}

// Get transaction by txid
app.get("/api/tx/:txid", async (req, res) => {
  try {
    const txid = req.params.txid;
    const tx =
      (await Transaction.findOne({ txid }).lean()) ||
      (await findMempoolTx(txid));

    if (!tx) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    // Calculate confirmations dynamically
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (latestStats && tx.blockheight !== undefined) {
      tx.confirmations = latestStats.blocks - tx.blockheight + 1;
    }

    // Get block time if available
    if (tx.blockhash) {
      const block = await Block.findOne({ hash: tx.blockhash })
        .select("time")
        .lean();
      if (block) {
        tx.blocktime = block.time;
      }
    }

    // Populate prevout data for each input (address and value)
    if (tx.vin && tx.vin.length > 0) {
      for (let i = 0; i < tx.vin.length; i++) {
        const input = tx.vin[i];

        // Skip coinbase inputs
        if (input.coinbase) {
          continue;
        }

        // Fetch the previous transaction
        if (input.txid && input.vout !== undefined) {
          try {
            const prevTx = await Transaction.findOne({ txid: input.txid })
              .select("vout")
              .lean();

            const parent =
              prevTx ||
              (tx.mempool && TXID_RE.test(input.txid)
                ? await rpcCall("getrawtransaction", [input.txid, true]).catch(
                    () => null,
                  )
                : null);

            if (parent && parent.vout && parent.vout[input.vout]) {
              // Add the prevout data (the output being spent)
              tx.vin[i].prevout = {
                value: parent.vout[input.vout].value,
                scriptPubKey: parent.vout[input.vout].scriptPubKey,
              };
            }
          } catch (err) {
            console.error(`Error fetching prevout for input ${i}:`, err);
            // Continue without prevout data for this input
          }
        }
      }
    }

    res.json(tx);
  } catch (error) {
    console.error("Error getting transaction:", error);
    res.status(500).json({ error: error.message });
  }
});

// Look up a timestamp (sha256coin.eu/timestamp) by the SHA-256 it records.
// Only transactions in mined blocks of the current chain count; orphaned
// blocks are ignored. When the same hash was stamped more than once, the
// earliest stamp is the proof and `count` says how many there are.
app.get("/api/stamp/:hash", async (req, res) => {
  try {
    const hash = String(req.params.hash).toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) {
      return res
        .status(400)
        .json({ error: "The hash must be 64 hexadecimal characters (a SHA-256)" });
    }

    const stamps = await Transaction.find({ stamps: hash, isOrphan: false })
      .select("txid blockhash blockheight")
      .sort({ blockheight: 1 })
      .limit(50)
      .lean();
    if (stamps.length === 0) {
      return res.json({ hash, found: false });
    }

    const first = stamps[0];
    const block = await Block.findOne({ hash: first.blockhash })
      .select("time mediantime")
      .lean();
    const latestStats = await Stats.findOne().sort({ timestamp: -1 }).lean();

    res.json({
      hash,
      found: true,
      count: stamps.length,
      txid: first.txid,
      blockheight: first.blockheight,
      blockhash: first.blockhash,
      blocktime: block ? block.time : null,
      mediantime: block ? block.mediantime : null,
      confirmations: latestStats ? latestStats.blocks - first.blockheight + 1 : null,
    });
  } catch (error) {
    console.error("Error looking up stamp:", error);
    res.status(500).json({ error: "Stamp lookup failed" });
  }
});

// Get mempool (unconfirmed transactions)
app.get("/api/mempool", async (req, res) => {
  try {
    // Get raw mempool with verbose details to get fee info
    const mempoolVerbose = await rpcCall("getrawmempool", [true]);

    if (!mempoolVerbose || typeof mempoolVerbose !== "object") {
      return res.json({
        transactions: [],
        stats: { count: 0, totalSize: 0, totalFees: 0, totalVSize: 0 },
      });
    }

    const mempoolTxIds = Object.keys(mempoolVerbose);

    if (mempoolTxIds.length === 0) {
      return res.json({
        transactions: [],
        stats: { count: 0, totalSize: 0, totalFees: 0, totalVSize: 0 },
      });
    }

    // Fetch the full transaction details for each txid in the mempool
    const txPromises = mempoolTxIds.map((txid) =>
      rpcCall("getrawtransaction", [txid, true]),
    );
    let fullTransactions = await Promise.all(txPromises);

    // Create a map of full transaction details by txid for easy lookup
    const txDetailsMap = new Map(fullTransactions.map((tx) => [tx.txid, tx]));

    // Combine the mempool-specific data (like fees) with the full transaction data
    let combinedTransactions = mempoolTxIds.map((txid) => {
      const mempoolEntry = mempoolVerbose[txid];
      const fullTx = txDetailsMap.get(txid);
      return {
        ...fullTx, // Full details like vin, vout
        ...mempoolEntry, // Mempool specific info like fees, time
        txid: txid, // Ensure txid is at the top level
      };
    });

    // --- Populate prevout data for inputs of mempool transactions ---
    // Collect all unique input txids that need prevout lookup
    const inputTxidsToFetch = new Set();
    combinedTransactions.forEach((tx) => {
      if (tx.vin) {
        tx.vin.forEach((input) => {
          // Only fetch if it's not a coinbase and prevout is missing
          if (
            !input.coinbase &&
            input.txid &&
            input.vout !== undefined &&
            !input.prevout
          ) {
            inputTxidsToFetch.add(input.txid);
          }
        });
      }
    });

    const prevTxMap = new Map();
    if (inputTxidsToFetch.size > 0) {
      // Fetch previous transactions from the MongoDB, not RPC, for efficiency
      const prevTxs = await Transaction.find({
        txid: { $in: Array.from(inputTxidsToFetch) },
      })
        .select("txid vout")
        .lean();

      prevTxs.forEach((tx) => {
        prevTxMap.set(tx.txid, tx);
      });
    }

    // Now, enrich the combinedTransactions with prevout data
    combinedTransactions = combinedTransactions.map((tx) => {
      if (tx.vin) {
        tx.vin = tx.vin.map((input) => {
          if (
            !input.coinbase &&
            input.txid &&
            input.vout !== undefined &&
            !input.prevout
          ) {
            const prevTx = prevTxMap.get(input.txid);
            if (prevTx && prevTx.vout && prevTx.vout[input.vout]) {
              return {
                ...input,
                prevout: {
                  value: prevTx.vout[input.vout].value,
                  scriptPubKey: prevTx.vout[input.vout].scriptPubKey,
                },
              };
            }
          }
          return input; // Return original input if no prevout to add or already exists
        });
      }
      return tx;
    });
    // --- End populate prevout data ---

    // Sort by time (most recent first) as a default sorting
    combinedTransactions.sort((a, b) => (b.time || 0) - (a.time || 0));

    // Calculate statistics
    const stats = {
      count: combinedTransactions.length,
      totalSize: combinedTransactions.reduce(
        (sum, tx) => sum + (tx.size || 0),
        0,
      ),
      totalFees: combinedTransactions.reduce(
        (sum, tx) => sum + (tx.fees?.base || 0),
        0,
      ),
      totalVSize: combinedTransactions.reduce(
        (sum, tx) => sum + (tx.vsize || 0),
        0,
      ),
    };

    res.json({
      transactions: combinedTransactions,
      stats,
    });
  } catch (error) {
    console.error("Error getting mempool:", error);
    res.status(500).json({
      error: error.message,
      transactions: [],
      stats: { count: 0, totalSize: 0, totalFees: 0, totalVSize: 0 },
    });
  }
});

// Get transactions by block hash or height
app.get("/api/block/:hashOrHeight/transactions", async (req, res) => {
  try {
    const input = req.params.hashOrHeight;
    let block;

    if (/^\d+$/.test(input)) {
      block = await Block.findOne({
        height: Number.parseInt(input, 10),
      }).lean();
    } else {
      block = await Block.findOne({ hash: input }).lean();
    }

    if (!block) {
      return res.status(404).json({ error: "Block not found" });
    }

    const transactions = await Transaction.find({
      txid: { $in: block.tx },
    }).lean();

    res.json(transactions);
  } catch (error) {
    console.error("Error getting block transactions:", error);
    res.status(500).json({ error: error.message });
  }
});

// Search (block height, block hash, or txid) - with extra rate limiting
app.get("/api/search/:query", searchLimiter, async (req, res) => {
  try {
    const query = req.params.query.trim();
    if (!query || query.length > MAX_SEARCH_QUERY_LENGTH) {
      return res.status(400).json({ error: "Invalid search query" });
    }

    // Try as block height
    if (/^\d+$/.test(query)) {
      const block = await Block.findOne({
        height: Number.parseInt(query, 10),
        isOrphan: false,
      }).lean();
      if (block) {
        return res.json({ type: "block", data: block });
      }
    }

    // Try as block hash
    const block = await Block.findOne({ hash: query }).lean();
    if (block) {
      return res.json({ type: "block", data: block });
    }

    // Try as transaction
    const tx = await Transaction.findOne({ txid: query }).lean();
    if (tx) {
      return res.json({ type: "transaction", data: tx });
    }

    // Try as a transaction still waiting in the node's mempool
    const mempoolTx = await findMempoolTx(query);
    if (mempoolTx) {
      return res.json({ type: "transaction", data: mempoolTx });
    }

    // Try as address (find transactions)
    const txsByAddress = await Transaction.find({
      $or: [
        { "vout.scriptPubKey.address": query },
        { "vin.prevout.scriptPubKey.address": query },
      ],
    })
      .limit(50)
      .sort({ blockheight: -1 })
      .lean();

    if (txsByAddress.length > 0) {
      return res.json({
        type: "address",
        data: { address: query, transactions: txsByAddress },
      });
    }

    res.status(404).json({ error: "No results found for the given query" });
  } catch (error) {
    console.error("Error searching:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get mempool info
app.get("/api/mempool", async (req, res) => {
  try {
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });

    if (!latestStats) {
      return res.status(503).json({ error: "No data available" });
    }

    res.json({
      size: latestStats.mempoolsize || 0,
    });
  } catch (error) {
    console.error("Error getting mempool:", error);
    res.status(500).json({ error: error.message });
  }
});

// Address results are cached briefly so repeated polling of one address
// (wallets, mining dashboards) does not redo the lookups on every request.
const ADDRESS_CACHE_TTL = 15 * 1000;
const ADDRESS_CACHE_MAX = 200;
const addressCache = new Map(); // address -> {timestamp, promise}

function getAddressData(address) {
  const now = Date.now();
  const cached = addressCache.get(address);
  if (cached && now - cached.timestamp < ADDRESS_CACHE_TTL) {
    return cached.promise;
  }

  const promise = buildAddressData(address);
  addressCache.delete(address);
  addressCache.set(address, { timestamp: now, promise });
  promise.catch(() => addressCache.delete(address));

  // Evict the oldest entries
  while (addressCache.size > ADDRESS_CACHE_MAX) {
    addressCache.delete(addressCache.keys().next().value);
  }
  return promise;
}

async function buildAddressData(address) {
  // Step 1: Find all transactions where address received coins (in outputs)
  const receivingTxs = await Transaction.find({
    "vout.scriptPubKey.address": address,
  })
    .select("txid vout blockheight isOrphan vin.coinbase")
    .lean();

  // Build a set of output references that belong to this address
  const addressOutputs = new Set();
  receivingTxs.forEach((tx) => {
    tx.vout.forEach((output, index) => {
      if (output.scriptPubKey && output.scriptPubKey.address === address) {
        addressOutputs.add(`${tx.txid}:${index}`);
      }
    });
  });

  // Step 2: Find transactions that spend from this address
  // (transactions that have inputs referencing our address's outputs)
  const spendingTxIds = new Set();
  const spentOutputs = new Set(); // txid:vout spent by non-orphan txs
  if (addressOutputs.size > 0) {
    // Get list of unique txids that have outputs belonging to this address
    const receivingTxIds = Array.from(
      new Set(receivingTxs.map((tx) => tx.txid)),
    );

    // Find all transactions that have inputs spending these outputs
    const allTxsWithInputs = await Transaction.find({
      "vin.txid": { $in: receivingTxIds },
    })
      .select("txid vin isOrphan")
      .lean();

    console.log(
      `Address ${address}: Found ${allTxsWithInputs.length} transactions with inputs referencing ${receivingTxIds.length} receiving txs, checking ${addressOutputs.size} address outputs`,
    );

    let matchedInputs = 0;
    allTxsWithInputs.forEach((tx) => {
      tx.vin.forEach((input) => {
        if (!input.coinbase && input.txid && input.vout !== undefined) {
          const outputRef = `${input.txid}:${input.vout}`;
          if (addressOutputs.has(outputRef)) {
            spendingTxIds.add(tx.txid);
            matchedInputs++;
          }
          if (tx.isOrphan === false) {
            spentOutputs.add(outputRef);
          }
        }
      });
    });

    console.log(
      `Address ${address}: Matched ${matchedInputs} inputs spending address outputs, found ${spendingTxIds.size} spending transactions`,
    );
  }

  // Step 3: Get full transaction details for all involved transactions
  const allTxIds = new Set([
    ...receivingTxs.map((tx) => tx.txid),
    ...Array.from(spendingTxIds),
  ]);

  const transactions = await Transaction.find({
    txid: { $in: Array.from(allTxIds) },
  })
    .sort({ blockheight: -1 })
    .lean();

  console.log(
    `Address ${address}: Found ${receivingTxs.length} receiving txs, ${spendingTxIds.size} spending txs, ${transactions.length} total`,
  );

  // Get current block height for coinbase maturity check
  const latestBlock = await Block.findOne().sort({ height: -1 });
  const currentHeight = latestBlock ? latestBlock.height : 0;
  const COINBASE_MATURITY = 200; // S256 coin maturity requirement

  // Get block times for transactions missing time field
  const blockHeights = [
    ...new Set(
      transactions.map((tx) => tx.blockheight).filter((h) => h !== undefined),
    ),
  ];
  const blocks = await Block.find({ height: { $in: blockHeights } })
    .select("height time")
    .lean();
  const blockTimeMap = new Map(blocks.map((b) => [b.height, b.time]));

  // Calculate balance using UTXO method for consistency with holders page.
  // Only this address's receiving txs (step 1) and the non-orphan txs
  // spending them (step 2) matter, so the whole collection is not loaded.
  const addressTxs = receivingTxs.filter((tx) => tx.isOrphan === false);

  // Unspent outputs to this address (excluding immature coinbase)
  let balance = 0;
  let immatureBalance = 0;
  for (const tx of addressTxs) {
    // Check if it's a coinbase transaction
    const isCoinbase = tx.vin && tx.vin.length > 0 && tx.vin[0].coinbase;

    // Calculate confirmations (only if we have blockheight)
    const confirmations =
      tx.blockheight !== undefined ? currentHeight - tx.blockheight + 1 : 0;

    // Skip immature coinbase outputs (need MORE than maturity confirmations)
    if (isCoinbase && confirmations <= COINBASE_MATURITY) {
      continue;
    }

    for (const vout of tx.vout) {
      if (
        vout.scriptPubKey &&
        vout.scriptPubKey.address === address &&
        !spentOutputs.has(`${tx.txid}:${vout.n}`)
      ) {
        balance += vout.value;
      }
    }
  }

  // Calculate immature coinbase balance separately
  for (const tx of addressTxs) {
    const isCoinbase = tx.vin && tx.vin.length > 0 && tx.vin[0].coinbase;
    const confirmations =
      tx.blockheight !== undefined ? currentHeight - tx.blockheight + 1 : 0;

    if (
      isCoinbase &&
      confirmations > 0 &&
      confirmations <= COINBASE_MATURITY
    ) {
      for (const vout of tx.vout) {
        if (vout.scriptPubKey.address === address) {
          immatureBalance += vout.value;
        }
      }
    }
  }

  // Collect all unique input txids that need prevout lookup
  const inputTxids = new Set();
  transactions.forEach((tx) => {
    if (tx.vin) {
      tx.vin.forEach((input) => {
        if (!input.coinbase && !input.prevout && input.txid) {
          inputTxids.add(input.txid);
        }
      });
    }
  });

  // Batch fetch all needed previous transactions
  const prevTxMap = new Map();
  if (inputTxids.size > 0) {
    const prevTxs = await Transaction.find({
      txid: { $in: Array.from(inputTxids) },
    })
      .select("txid vout")
      .lean();

    prevTxs.forEach((tx) => {
      prevTxMap.set(tx.txid, tx);
    });
  }

  // Enrich transactions with block time, prevout data, and calculate amounts for this address
  const enrichedTransactions = transactions.map((tx) => {
    // Add block time if missing
    let enrichedTx = { ...tx };
    if (!tx.time && !tx.blocktime) {
      const blockTime = blockTimeMap.get(tx.blockheight);
      enrichedTx.time = blockTime;
      enrichedTx.blocktime = blockTime;
    }

    // Calculate confirmations dynamically
    if (currentHeight && tx.blockheight !== undefined) {
      enrichedTx.confirmations = currentHeight - tx.blockheight + 1;
    }

    // Calculate amounts for this specific address
    let receivedAmount = 0;
    let sentAmount = 0;

    // Sum outputs to this address (received)
    if (enrichedTx.vout) {
      enrichedTx.vout.forEach((output) => {
        if (output.scriptPubKey && output.scriptPubKey.address === address) {
          receivedAmount += parseFloat(output.value);
        }
      });
    }

    // Sum inputs from this address (sent)
    if (enrichedTx.vin && enrichedTx.vin.length > 0) {
      enrichedTx.vin.forEach((input) => {
        // Skip coinbase inputs
        if (input.coinbase) {
          return;
        }

        // First check if prevout is already stored in the transaction (from sync)
        if (input.prevout && input.prevout.scriptPubKey) {
          if (input.prevout.scriptPubKey.address === address) {
            sentAmount += parseFloat(input.prevout.value);
          }
          return;
        }

        // Fall back to looking up the previous transaction output
        if (input.txid && input.vout !== undefined) {
          const prevTx = prevTxMap.get(input.txid);
          if (prevTx && prevTx.vout && prevTx.vout[input.vout]) {
            const prevOut = prevTx.vout[input.vout];

            // Check if this input came from our address
            if (
              prevOut.scriptPubKey &&
              prevOut.scriptPubKey.address === address
            ) {
              sentAmount += parseFloat(prevOut.value);
            }
          }
        }
      });
    }

    // Calculate net amount and direction
    const netAmount =
      sentAmount > 0 ? -(sentAmount - receivedAmount) : receivedAmount;
    const direction = sentAmount > 0 ? "out" : "in";

    // Add calculated data to transaction
    enrichedTx.addressAmount = {
      received: receivedAmount,
      sent: sentAmount,
      net: netAmount,
      direction: direction,
    };

    return enrichedTx;
  });

  const outgoingCount = enrichedTransactions.filter(
    (tx) => tx.addressAmount.direction === "out",
  ).length;
  console.log(
    `Address ${address}: enriched ${transactions.length} transactions, ${outgoingCount} outgoing, fetched ${prevTxMap.size} previous txs`,
  );

  // Calculate received and sent from NET transaction amounts (matches what users see in transaction list)
  // Important: Exclude immature coinbase transactions (need > 200 confirmations)
  let received = 0;
  let sent = 0;

  enrichedTransactions.forEach((tx) => {
    if (tx.addressAmount) {
      // Check if this is a coinbase transaction
      const isCoinbase = tx.vin && tx.vin.length > 0 && tx.vin[0].coinbase;

      // Calculate confirmations
      const confirmations =
        tx.blockheight !== undefined ? currentHeight - tx.blockheight + 1 : 0;

      // Skip immature coinbase transactions
      if (isCoinbase && confirmations <= COINBASE_MATURITY) {
        return;
      }

      const netAmount = tx.addressAmount.net;
      if (netAmount > 0) {
        // Positive net = received
        received += netAmount;
      } else if (netAmount < 0) {
        // Negative net = sent
        sent += Math.abs(netAmount);
      }
    }
  });

  return {
    balance,
    immatureBalance,
    received,
    sent,
    transactions: enrichedTransactions,
  };
}

// Get address info (balance and transactions)
app.get("/api/address/:address/txs", async (req, res) => {
  try {
    const address = req.params.address;
    const requestedOffset = Number.parseInt(req.query.offset || "0", 10);
    const requestedLimit = Number.parseInt(req.query.limit || "10", 10);
    const offset = Number.isFinite(requestedOffset)
      ? Math.max(requestedOffset, 0)
      : 0;
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), MAX_ADDRESS_TX_LIMIT)
      : 10;

    const data = await getAddressData(address);

    res.json({
      address,
      balance: data.balance,
      immatureBalance: data.immatureBalance,
      received: data.received,
      sent: data.sent,
      txCount: data.transactions.length,
      transactions: data.transactions.slice(offset, offset + limit),
    });
  } catch (error) {
    console.error("Error getting address info:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get network stats history
app.get("/api/stats/history", async (req, res) => {
  try {
    const requestedHours = Number.parseInt(req.query.hours || "24", 10);
    const hours = Number.isFinite(requestedHours)
      ? Math.min(Math.max(requestedHours, 1), MAX_STATS_HOURS)
      : 24;
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const stats = await Stats.find({
      timestamp: { $gte: since },
    })
      .sort({ timestamp: 1 })
      .lean();

    res.json(stats);
  } catch (error) {
    console.error("Error getting stats history:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get chart data for various metrics
app.get("/api/charts/:metric", async (req, res) => {
  try {
    const metric = req.params.metric;
    const requestedDays = Number.parseInt(req.query.days || "7", 10);
    const days = Number.isFinite(requestedDays)
      ? Math.min(Math.max(requestedDays, 1), MAX_CHART_DAYS)
      : 7;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    let data = [];

    switch (metric) {
      case "hashrate":
        // Get hashrate from stats, one sample per hour
        const hashrateStats = await Stats.find({
          timestamp: { $gte: since },
        })
          .sort({ timestamp: 1 })
          .lean();

        // Group by hour to reduce data points
        const hashrateByHour = {};
        hashrateStats.forEach((stat) => {
          const hour = new Date(stat.timestamp).setMinutes(0, 0, 0);
          if (
            !hashrateByHour[hour] ||
            stat.timestamp > hashrateByHour[hour].timestamp
          ) {
            hashrateByHour[hour] = stat;
          }
        });

        data = Object.values(hashrateByHour).map((stat) => ({
          timestamp: stat.timestamp,
          value: stat.networkhashps || 0,
        }));
        break;

      case "difficulty":
        // Get difficulty from stats
        const difficultyStats = await Stats.find({
          timestamp: { $gte: since },
        })
          .sort({ timestamp: 1 })
          .lean();

        const difficultyByHour = {};
        difficultyStats.forEach((stat) => {
          const hour = new Date(stat.timestamp).setMinutes(0, 0, 0);
          if (
            !difficultyByHour[hour] ||
            stat.timestamp > difficultyByHour[hour].timestamp
          ) {
            difficultyByHour[hour] = stat;
          }
        });

        data = Object.values(difficultyByHour).map((stat) => ({
          timestamp: stat.timestamp,
          value: stat.difficulty || 0,
        }));
        break;

      case "transactions":
        // Get transaction count per day from blocks
        const txBlocks = await Block.find({
          time: { $gte: Math.floor(since.getTime() / 1000) },
        })
          .select("time nTx")
          .sort({ time: 1 })
          .lean();

        // Group by day
        const txByDay = {};
        txBlocks.forEach((block) => {
          const day = new Date(block.time * 1000).setHours(0, 0, 0, 0);
          if (!txByDay[day]) {
            txByDay[day] = { timestamp: new Date(day), count: 0 };
          }
          txByDay[day].count += block.nTx || 0;
        });

        data = Object.values(txByDay).map((day) => ({
          timestamp: day.timestamp,
          value: day.count,
        }));
        break;

      case "blocksize":
        // Get average block size per day
        const sizeBlocks = await Block.find({
          time: { $gte: Math.floor(since.getTime() / 1000) },
        })
          .select("time size")
          .sort({ time: 1 })
          .lean();

        // Group by day and calculate average
        const sizeByDay = {};
        sizeBlocks.forEach((block) => {
          const day = new Date(block.time * 1000).setHours(0, 0, 0, 0);
          if (!sizeByDay[day]) {
            sizeByDay[day] = { timestamp: new Date(day), total: 0, count: 0 };
          }
          sizeByDay[day].total += block.size || 0;
          sizeByDay[day].count += 1;
        });

        data = Object.values(sizeByDay).map((day) => ({
          timestamp: day.timestamp,
          value: day.count > 0 ? day.total / day.count : 0,
        }));
        break;

      case "blocks":
        // Get blocks mined per day
        const blocks = await Block.find({
          time: { $gte: Math.floor(since.getTime() / 1000) },
        })
          .select("time")
          .sort({ time: 1 })
          .lean();

        const blocksByDay = {};
        blocks.forEach((block) => {
          const day = new Date(block.time * 1000).setHours(0, 0, 0, 0);
          if (!blocksByDay[day]) {
            blocksByDay[day] = { timestamp: new Date(day), count: 0 };
          }
          blocksByDay[day].count += 1;
        });

        data = Object.values(blocksByDay).map((day) => ({
          timestamp: day.timestamp,
          value: day.count,
        }));
        break;

      default:
        return res.status(400).json({
          error:
            "Invalid metric. Use: hashrate, difficulty, transactions, blocksize, or blocks",
        });
    }

    res.json({ metric, days, data });
  } catch (error) {
    console.error("Error getting chart data:", error);
    res.status(500).json({ error: error.message });
  }
});

// Price Cache
let priceCache = {
  data: null,
  timestamp: 0,
};
const PRICE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Holders Cache
let holdersCache = {
  data: null,
  timestamp: 0,
  isCalculating: false,
};
const HOLDERS_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

async function calculateHolders() {
  const now = Date.now();

  // Return cached data if valid
  if (holdersCache.data && now - holdersCache.timestamp < HOLDERS_CACHE_TTL) {
    return holdersCache.data;
  }

  // If already calculating, wait or return old data
  if (holdersCache.isCalculating && holdersCache.data) {
    return holdersCache.data;
  }

  holdersCache.isCalculating = true;

  try {
    // Get current block height for coinbase maturity check
    const latestBlock = await Block.findOne().sort({ height: -1 });
    const currentHeight = latestBlock ? latestBlock.height : 0;
    const COINBASE_MATURITY = 200; // S256 coin maturity requirement

    // Stream all transactions to calculate balances using UTXO method.
    // Only the necessary fields, one document at a time, so the whole
    // collection is never held in memory.
    const cursor = Transaction.find(
      { isOrphan: false },
      "txid blockheight vin.coinbase vin.txid vin.vout vout.n vout.value vout.scriptPubKey.address",
    )
      .lean()
      .cursor();

    // Build UTXO set
    const utxos = {}; // Map of txid:vout -> {address, value}
    const spent = new Set(); // txid:vout spent by any input
    const txCounts = {}; // Map of address -> unique txid set

    // Create all outputs (excluding immature coinbase) and collect spends
    for await (const tx of cursor) {
      for (const vin of tx.vin) {
        if (!vin.coinbase && vin.txid && vin.vout !== undefined) {
          spent.add(`${vin.txid}:${vin.vout}`);
        }
      }

      // Check if it's a coinbase transaction
      const isCoinbase = tx.vin && tx.vin.length > 0 && tx.vin[0].coinbase;

      // Calculate confirmations
      const confirmations =
        tx.blockheight !== undefined ? currentHeight - tx.blockheight + 1 : 0;

      // Skip immature coinbase outputs
      if (isCoinbase && confirmations <= COINBASE_MATURITY) {
        continue;
      }

      for (const vout of tx.vout) {
        if (vout.scriptPubKey && vout.scriptPubKey.address) {
          const utxoKey = `${tx.txid}:${vout.n}`;
          utxos[utxoKey] = {
            address: vout.scriptPubKey.address,
            value: vout.value,
          };

          // Track unique transactions per address
          if (!txCounts[vout.scriptPubKey.address]) {
            txCounts[vout.scriptPubKey.address] = new Set();
          }
          txCounts[vout.scriptPubKey.address].add(tx.txid);
        }
      }
    }

    // Remove spent outputs
    for (const utxoKey of spent) {
      delete utxos[utxoKey];
    }

    // Calculate balances from unspent outputs
    const balances = {};
    for (const utxo of Object.values(utxos)) {
      balances[utxo.address] = (balances[utxo.address] || 0) + utxo.value;
    }

    // Convert to array and sort by balance
    const allHolders = Object.entries(balances)
      .map(([address, balance]) => ({
        address,
        balance,
        txCount: txCounts[address] ? txCounts[address].size : 0,
      }))
      .filter((h) => h.balance > 0)
      .sort((a, b) => b.balance - a.balance);

    // Calculate total supply
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    const blockCount = latestStats ? latestStats.blocks : 0;

    const initialReward = 100;
    const halvingInterval = 420000;
    let circulatingSupply = 0;
    let currentBlock = 0;
    let currentReward = initialReward;

    while (currentBlock < blockCount) {
      const nextHalving = Math.min(currentBlock + halvingInterval, blockCount);
      const blocksInThisEra = nextHalving - currentBlock;
      circulatingSupply += blocksInThisEra * currentReward;
      currentBlock = nextHalving;
      currentReward /= 2;
    }

    holdersCache = {
      data: {
        allHolders,
        circulatingSupply,
        totalHolders: allHolders.length,
        timestamp: now,
      },
      timestamp: now,
      isCalculating: false,
    };

    return holdersCache.data;
  } catch (error) {
    holdersCache.isCalculating = false;
    console.error("Error calculating holders:", error);
    throw error;
  }
}

// Last non-empty rate in Live Coin Watch's history for S256, or null.
// The history is bucketed by the size of the window, so a long window returns
// older, coarser points: start with a short window (the newest point matches
// the price Live Coin Watch shows) and widen it only while nothing is found.
async function fetchLastTradedPrice(apiKey) {
  const end = Date.now();
  for (const days of [14, 30, 90, 180, 365]) {
    try {
      const response = await axios.post(
        "https://api.livecoinwatch.com/coins/single/history",
        {
          currency: "USD",
          code: "S256",
          start: end - days * 24 * 60 * 60 * 1000,
          end,
          meta: false,
        },
        {
          headers: { "content-type": "application/json", "x-api-key": apiKey },
          timeout: 5000,
        },
      );
      const history = Array.isArray(response.data?.history)
        ? response.data.history
        : [];
      for (let i = history.length - 1; i >= 0; i--) {
        const point = history[i];
        if (point && point.rate > 0 && Number.isFinite(point.date)) {
          return { rate: point.rate, date: point.date };
        }
      }
    } catch (error) {
      console.error("Error getting last traded price:", error.message);
      return null;
    }
  }
  return null;
}

// TEMPORARY: Live Coin Watch has not picked up the NestEx market yet and shows
// a stale price, so /api/price reads NestEx only (same JSON shape as before,
// the published "source: Live Coin Watch" wording stays). If NestEx fails, the
// last NestEx price is kept and NestEx is asked again 30 s later; Live Coin
// Watch is not asked, as its price would be the stale one. Set to false to go
// back to Live Coin Watch only, once it shows the NestEx price.
const USE_NESTEX_PRICE = true;

async function fetchNestexPrice() {
  try {
    const response = await axios.get("https://api.nestex.one/cg/tickers", {
      timeout: 5000,
    });
    const t = Array.isArray(response.data)
      ? response.data.find((x) => x.ticker_id === "S256_USDT")
      : null;
    const price = parseFloat(t?.last_price);
    if (!(price > 0)) return null;
    const old = parseFloat(t.oldltp24h);
    const volume = parseFloat(t.target_volume);
    const liquidity = parseFloat(t.liquidity);
    // Market cap = price x circulating supply (same schedule as /api/supply).
    let cap = null;
    try {
      const latestStats = await Stats.findOne().sort({ timestamp: -1 });
      if (latestStats && latestStats.blocks > 0) {
        let supply = 0;
        let block = 0;
        let reward = 100;
        while (block < latestStats.blocks) {
          const next = Math.min(block + 420000, latestStats.blocks);
          supply += (next - block) * reward;
          block = next;
          reward /= 2;
        }
        cap = price * supply;
      }
    } catch (error) {
      console.error("Error calculating market cap:", error.message);
    }
    // No lastTraded: this is a live price (clients show lastTraded as "not live").
    return {
      name: "SHA256COIN",
      price,
      volume: Number.isFinite(volume) ? volume : null,
      cap,
      liquidity: Number.isFinite(liquidity) ? liquidity : null,
      change24h: old > 0 ? (price / old - 1) * 100 : null,
    };
  } catch (error) {
    console.error("Error getting price from NestEx:", error.message);
    return null;
  }
}

// Get S256 price from Live Coin Watch
app.get("/api/price", async (req, res) => {
  try {
    const now = Date.now();
    // Check if cache is still valid
    if (priceCache.data && now - priceCache.timestamp < PRICE_CACHE_TTL) {
      return res.json(priceCache.data);
    }

    if (USE_NESTEX_PRICE) {
      const nestex = await fetchNestexPrice();
      if (nestex) {
        priceCache = { data: nestex, timestamp: now };
        return res.json(nestex);
      }
      if (priceCache.data) {
        priceCache = {
          data: priceCache.data,
          timestamp: now - PRICE_CACHE_TTL + 30 * 1000,
        };
        return res.json(priceCache.data);
      }
      return res
        .status(503)
        .json({ error: "Price information currently unavailable" });
    }

    const LCW_API_KEY = process.env.LCW_API_KEY;

    if (!LCW_API_KEY) {
      console.error("LCW_API_KEY is not configured in .env");
      return res.status(503).json({ error: "Price API key not configured" });
    }

    const response = await axios.post(
      "https://api.livecoinwatch.com/coins/single",
      {
        currency: "USD",
        code: "S256",
        meta: true,
      },
      {
        headers: {
          "content-type": "application/json",
          "x-api-key": LCW_API_KEY,
        },
        timeout: 5000,
      },
    );

    const priceData = response.data;

    // Map to custom format
    const customPriceData = {
      name: priceData.name,
      price: priceData.rate,
      volume: priceData.volume,
      cap: priceData.cap,
      liquidity: priceData.liquidity,
      // 24h change in percent. Live Coin Watch gives delta.day as the ratio to
      // the price 24h ago, and null while no market trades S256.
      change24h: Number.isFinite(priceData.delta?.day)
        ? (priceData.delta.day - 1) * 100
        : null,
    };

    // While no market trades S256, Live Coin Watch returns rate: null, but its
    // site still shows the last traded price. Its history keeps that price, so
    // fall back to it and say when it was last traded (lastTraded, in ms).
    if (!(customPriceData.price > 0)) {
      const last = await fetchLastTradedPrice(LCW_API_KEY);
      if (last) {
        customPriceData.price = last.rate;
        customPriceData.lastTraded = last.date;
      }
    }

    // No usable price this time (LCW sent rate: null and the history lookup
    // failed or was empty): keep serving the last good price instead of
    // caching null, and look again in 30 s rather than after the full TTL.
    if (!(customPriceData.price > 0) && priceCache.data?.price > 0) {
      priceCache = {
        data: priceCache.data,
        timestamp: now - PRICE_CACHE_TTL + 30 * 1000,
      };
      return res.json(priceCache.data);
    }

    // Update cache
    priceCache = {
      data: customPriceData,
      timestamp: now,
    };

    res.json(customPriceData);
  } catch (error) {
    console.error("Error getting price from Live Coin Watch:", error.message);

    // If API fails, return cached data even if expired, or return a useful error
    if (priceCache.data) {
      return res.json(priceCache.data);
    }

    res.status(503).json({ error: "Price information currently unavailable" });
  }
});

// Health check
app.get("/api/health", async (req, res) => {
  try {
    const latestBlock = await Block.findOne().sort({ height: -1 });
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });

    const blockAge = latestBlock ? Date.now() / 1000 - latestBlock.time : null;
    const statsAge = latestStats
      ? (Date.now() - latestStats.timestamp.getTime()) / 1000
      : null;

    res.json({
      status: "ok",
      database: "connected",
      latestBlock: latestBlock ? latestBlock.height : null,
      blockAge: blockAge ? `${Math.floor(blockAge / 60)} minutes` : null,
      statsAge: statsAge ? `${Math.floor(statsAge)} seconds` : null,
      syncing: statsAge > 120 ? "warning: stats older than 2 minutes" : "ok",
    });
  } catch (error) {
    res.status(500).json({
      status: "error",
      error: error.message,
    });
  }
});

// Network health: warnings shown in the banner on the home page.
// One miner holding most of the hashrate can reorg the chain, so the banner
// tells users and exchanges when to wait for extra confirmations.
const TARGET_SPACING = 20 * 60; // nPowTargetSpacing
const HEALTH_WINDOW = 96; // LWMA window
const HEALTH_STALL_SECONDS = 6 * TARGET_SPACING; // LWMA's solve-time cap
const HEALTH_MINER_SHARE = 0.5;
const HEALTH_REORG_DEPTH = 2;
const HEALTH_REORG_HOURS = 24;
const MIN_PEER_VERSION = 70101; // 3.0.1
const healthCache = { data: null, timestamp: 0 };

async function computeNetworkHealth() {
  const now = Math.floor(Date.now() / 1000);
  const warnings = [];

  const blocks = await Block.find({ isOrphan: false })
    .sort({ height: -1 })
    .limit(HEALTH_WINDOW)
    .select("height time tx")
    .lean();
  const tip = blocks[0];

  // 1. No new block for a long time: the pool may be mining in private.
  const blockAge = tip ? now - tip.time : null;
  if (blockAge !== null && blockAge > HEALTH_STALL_SECONDS) {
    warnings.push({
      type: "stall",
      level: "warning",
      message: `No new block for ${Math.floor(blockAge / 3600)}h ${Math.floor((blockAge % 3600) / 60)}m. Wait for extra confirmations before accepting payments.`,
    });
  }

  // 2. Recent reorgs. sync.js marks replaced blocks as orphans; blocks marked
  // within one minute of each other count as one reorg.
  const since = new Date(Date.now() - HEALTH_REORG_HOURS * 3600 * 1000);
  const orphans = await Block.find({ isOrphan: true, updatedAt: { $gte: since } })
    .sort({ updatedAt: 1 })
    .select("height updatedAt")
    .lean();
  const reorgs = [];
  for (const o of orphans) {
    const last = reorgs[reorgs.length - 1];
    if (last && o.updatedAt - last.time < 60 * 1000) {
      last.depth++;
      last.fromHeight = Math.min(last.fromHeight, o.height);
    } else {
      reorgs.push({ time: o.updatedAt, depth: 1, fromHeight: o.height });
    }
  }
  const deepest = reorgs.reduce((m, r) => (r.depth > m.depth ? r : m), { depth: 0 });
  if (deepest.depth >= HEALTH_REORG_DEPTH) {
    warnings.push({
      type: "reorg",
      level: "warning",
      message: `A ${deepest.depth}-block reorg replaced blocks from height ${deepest.fromHeight} in the last ${HEALTH_REORG_HOURS} hours. Check your recent payments and wait for extra confirmations.`,
    });
  }

  // 3. One miner finding most blocks in the LWMA window (by first coinbase
  // output address).
  const coinbaseIds = blocks.map((b) => b.tx && b.tx[0]).filter(Boolean);
  const coinbases = await Transaction.find({ txid: { $in: coinbaseIds } })
    .select("vout.scriptPubKey.address")
    .lean();
  const counts = {};
  for (const tx of coinbases) {
    const out = (tx.vout || []).find((v) => v.scriptPubKey && v.scriptPubKey.address);
    if (out) counts[out.scriptPubKey.address] = (counts[out.scriptPubKey.address] || 0) + 1;
  }
  let topMiner = null;
  for (const [address, count] of Object.entries(counts)) {
    if (!topMiner || count > topMiner.blocks) topMiner = { address, blocks: count };
  }
  if (topMiner && topMiner.blocks / blocks.length > HEALTH_MINER_SHARE) {
    warnings.push({
      type: "miner",
      level: "notice",
      message: `One miner found ${topMiner.blocks} of the last ${blocks.length} blocks. Exchanges and merchants should wait for extra confirmations. Help keep S256 decentralized: mine on a different pool or run your own.`,
      link: { text: "Mining pools", url: "https://sha256coin.eu/mining.html" },
    });
  }

  // 4. Peers on versions older than 3.0.1 are on the pre-fork chain.
  let oldPeers = null;
  try {
    const peers = await rpcCall("getpeerinfo");
    oldPeers = peers.filter((p) => p.version < MIN_PEER_VERSION).length;
  } catch (error) {
    // The other checks still work without the node.
  }

  return {
    height: tip ? tip.height : null,
    blockAge,
    window: blocks.length,
    // Block count and share only; the API doesn't publish the address.
    topMiner: topMiner && {
      blocks: topMiner.blocks,
      share: Math.round((topMiner.blocks / blocks.length) * 1000) / 10,
    },
    reorgs,
    oldPeers,
    warnings,
    updated: now,
  };
}

app.get("/api/network-health", async (req, res) => {
  try {
    if (!healthCache.data || Date.now() - healthCache.timestamp > 60 * 1000) {
      healthCache.data = await computeNetworkHealth();
      healthCache.timestamp = Date.now();
    }
    res.json(healthCache.data);
  } catch (error) {
    console.error("Error getting network health:", error);
    res.status(500).json({ error: "Network health unavailable" });
  }
});

// ========================================
// MiningPoolStats Compatible API Endpoints
// ========================================

// Get current block count
app.get("/api/getblockcount", async (req, res) => {
  try {
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (!latestStats) {
      return res.status(503).send("0");
    }
    res.send(latestStats.blocks.toString());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get current difficulty
app.get("/api/getdifficulty", async (req, res) => {
  try {
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (!latestStats) {
      return res.status(503).send("0");
    }
    res.send(latestStats.difficulty.toString());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get network hashrate
app.get("/api/getnetworkhashps", async (req, res) => {
  try {
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (!latestStats) {
      return res.status(503).send("0");
    }
    res.send(latestStats.networkhashps.toString());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get general info (comprehensive endpoint)
app.get("/api/getinfo", async (req, res) => {
  try {
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (!latestStats) {
      return res.status(503).json({ error: "No data available" });
    }

    res.json({
      blocks: latestStats.blocks,
      difficulty: latestStats.difficulty,
      networkhashps: latestStats.networkhashps,
      connections: latestStats.connections,
      chainwork: latestStats.chainwork,
      chain: "main",
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get coin supply info
app.get("/api/supply", async (req, res) => {
  try {
    const latestStats = await Stats.findOne().sort({ timestamp: -1 });
    if (!latestStats) {
      return res.status(503).json({ error: "No data available" });
    }

    const blockCount = latestStats.blocks;

    // S256 parameters
    const initialReward = 100; // 100 S256 per block
    const halvingInterval = 420000;

    // Calculate circulating supply
    let circulatingSupply = 0;
    let currentBlock = 0;
    let currentReward = initialReward;

    while (currentBlock < blockCount) {
      const nextHalving = Math.min(currentBlock + halvingInterval, blockCount);
      const blocksInThisEra = nextHalving - currentBlock;
      circulatingSupply += blocksInThisEra * currentReward;
      currentBlock = nextHalving;
      currentReward /= 2;
    }

    res.json({
      circulatingSupply: circulatingSupply,
      totalSupply: 84000000,
      maxSupply: 84000000,
      blocks: blockCount,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get top holders (rich list)
app.get("/api/holders", async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const { allHolders, circulatingSupply, totalHolders } =
      await calculateHolders();

    const topHolders = allHolders.slice(0, limit).map((holder, index) => ({
      rank: index + 1,
      ...holder,
      percentage:
        circulatingSupply > 0 ? (holder.balance / circulatingSupply) * 100 : 0,
    }));

    res.json({
      holders: topHolders,
      totalHolders,
      circulatingSupply,
      topHoldersBalance: topHolders.reduce((sum, h) => sum + h.balance, 0),
    });
  } catch (error) {
    console.error("Error getting holders:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get rank for a specific address or balance
app.get("/api/holders/rank", async (req, res) => {
  try {
    const { address, balance } = req.query;

    if (!address && !balance) {
      return res
        .status(400)
        .json({ error: "Either address or balance parameter is required" });
    }

    const { allHolders, circulatingSupply, totalHolders } =
      await calculateHolders();

    let result = {
      circulatingSupply,
      totalHolders,
    };

    if (address) {
      const rankIndex = allHolders.findIndex((h) => h.address === address);
      if (rankIndex !== -1) {
        const holder = allHolders[rankIndex];
        result = {
          ...result,
          address: holder.address,
          balance: holder.balance,
          rank: rankIndex + 1,
          percentage:
            circulatingSupply > 0
              ? (holder.balance / circulatingSupply) * 100
              : 0,
          txCount: holder.txCount,
        };
      } else {
        return res
          .status(404)
          .json({ error: "Address not found in holders list" });
      }
    } else if (balance) {
      const searchBalance = parseFloat(balance);
      if (isNaN(searchBalance)) {
        return res.status(400).json({ error: "Invalid balance value" });
      }

      // Find where this balance would land
      // Since allHolders is sorted desc, find first index where holder.balance <= searchBalance
      let rank = allHolders.findIndex((h) => h.balance <= searchBalance);

      // If not found, it's lower than all existing holders
      if (rank === -1) {
        rank = allHolders.length + 1;
      } else {
        rank = rank + 1; // 1-based index
      }

      result = {
        ...result,
        searchBalance,
        rank,
        percentage:
          circulatingSupply > 0 ? (searchBalance / circulatingSupply) * 100 : 0,
      };
    }

    res.json(result);
  } catch (error) {
    console.error("Error getting holder rank:", error);
    res.status(500).json({ error: error.message });
  }
});

// Get network peers
app.get("/api/peers", async (req, res) => {
  try {
    const peerInfo = await rpcCall("getpeerinfo");

    // Add country information to each peer
    const peersWithGeo = peerInfo.map((peer) => {
      // Extract IP from "ip:port" format (handle both IPv4 and IPv6)
      let ip = null;
      if (peer.addr) {
        if (peer.addr.startsWith("[")) {
          // IPv6: extract between [ and ]
          const endBracket = peer.addr.indexOf("]");
          if (endBracket !== -1) {
            ip = peer.addr.substring(1, endBracket);
          }
        } else {
          // IPv4: split on first colon
          ip = peer.addr.split(":")[0];
        }
      }

      // Look up geolocation
      let country = null;
      let countryCode = null;
      let lat = null;
      let lon = null;

      if (ip) {
        const geo = geoip.lookup(ip);
        if (geo) {
          countryCode = geo.country;
          country = geo.country;
          if (geo.ll && geo.ll.length === 2) {
            lat = geo.ll[0];
            lon = geo.ll[1];
          }
        }
      }

      return {
        ...peer,
        country,
        countryCode,
        lat,
        lon,
        ip,
      };
    });

    res.json({
      peers: peersWithGeo,
      count: peersWithGeo.length,
    });
  } catch (error) {
    console.error("Error getting peer info:", error);
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// WALLET API ENDPOINTS (for S256 Wallet mobile app compatibility)
// =============================================================================

// Get address transactions with pagination
// Used by wallet to fetch transaction history
app.get("/ext/getaddresstxs/:address/:start/:limit", async (req, res) => {
  try {
    const { address, start, limit } = req.params;
    const parsedStart = Number.parseInt(start || "0", 10);
    const parsedLimit = Number.parseInt(limit || "50", 10);
    const startIndex = Number.isFinite(parsedStart)
      ? Math.max(parsedStart, 0)
      : 0;
    const limitCount = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 100)
      : 50; // Max 100 per request

    // Query transactions where address is in vout OR vin
    const transactions = await Transaction.find({
      isOrphan: false,
      $or: [
        { "vout.scriptPubKey.address": address },
        { "vin.prevout.scriptPubKey.address": address },
      ],
    })
      .sort({ blockheight: -1 }) // Most recent first
      .skip(startIndex)
      .limit(limitCount)
      .lean();

    // Get block timestamps for transactions that don't have time field
    const blockHeights = [
      ...new Set(
        transactions.map((tx) => tx.blockheight).filter((h) => h !== undefined),
      ),
    ];
    const blocks = await Block.find({ height: { $in: blockHeights } }).lean();
    const blockTimeMap = new Map(blocks.map((b) => [b.height, b.time]));

    // Format transactions for wallet app with sent/received/balance
    // Note: Balance is calculated cumulatively from transaction history
    let runningBalance = 0;

    const formattedTxs = transactions
      .reverse()
      .map((tx) => {
        // Calculate received: sum of vout amounts where address matches
        const received = (tx.vout || [])
          .filter((vout) => vout.scriptPubKey?.address === address)
          .reduce((sum, vout) => sum + (vout.value || 0), 0);

        // Calculate sent: sum of vin amounts where prevout address matches
        const sent = (tx.vin || [])
          .filter((vin) => vin.prevout?.scriptPubKey?.address === address)
          .reduce((sum, vin) => sum + (vin.prevout?.value || 0), 0);

        // Update running balance (received - sent for this tx)
        runningBalance += received - sent;

        // Get timestamp from tx.time, tx.blocktime, or block.time
        const timestamp =
          tx.time ||
          tx.blocktime ||
          (tx.blockheight !== undefined
            ? blockTimeMap.get(tx.blockheight)
            : null) ||
          0;

        return {
          txid: tx.txid,
          timestamp: timestamp,
          sent: sent,
          received: received,
          balance: runningBalance,
        };
      })
      .reverse(); // Reverse back to most recent first

    res.json(formattedTxs);
  } catch (error) {
    console.error("Error getting address transactions:", error);
    res.status(500).json({ error: error.message });
  }
});

// History of all addresses of one wallet together (see walletHistory.js).
// The addresses are never logged: together they would describe one wallet.
app.post("/api/wallet/history", walletLimiter, async (req, res) => {
  const request = parseRequest(req.body);
  if (request.error) return res.status(400).json({ error: request.error });
  try {
    res.set("Cache-Control", "no-store").json(await walletHistory(request));
  } catch (error) {
    console.error("Error getting wallet history:", error.message);
    res.status(500).json({ error: "Wallet history is not available right now" });
  }
});

// Get transaction by txid
// Used by wallet to show transaction details
app.get("/ext/gettx/:txid", async (req, res) => {
  try {
    const { txid } = req.params;

    // Find transaction in MongoDB
    const transaction = await Transaction.findOne({ txid }).lean();

    if (!transaction) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    // Calculate total output value (in satoshis)
    const totalOutput = (transaction.vout || []).reduce((sum, vout) => {
      return sum + (vout.value || 0);
    }, 0);

    // Format vin with amount and addresses
    // Fetch prevout data from database if not present
    const formattedVin = await Promise.all(
      (transaction.vin || []).map(async (vin) => {
        if (vin.coinbase) {
          return {
            coinbase: vin.coinbase,
            amount: 0,
            addresses: "Coinbase (Newly Generated Coins)",
          };
        }

        // Check if prevout data is already in the vin
        if (vin.prevout?.value !== undefined) {
          return {
            txid: vin.txid,
            vout: vin.vout,
            amount: Math.round(vin.prevout.value * 100000000),
            addresses: vin.prevout.scriptPubKey?.address || "Unknown",
          };
        }

        // Fetch prevout data from database
        try {
          const prevTx = await Transaction.findOne({ txid: vin.txid }).lean();
          if (prevTx && prevTx.vout && prevTx.vout[vin.vout]) {
            const prevOutput = prevTx.vout[vin.vout];
            return {
              txid: vin.txid,
              vout: vin.vout,
              amount: Math.round((prevOutput.value || 0) * 100000000),
              addresses: prevOutput.scriptPubKey?.address || "Unknown",
            };
          }
        } catch (err) {
          console.error(
            `Error fetching prevout for ${vin.txid}:${vin.vout}`,
            err,
          );
        }

        // Fallback if prevout not found
        return {
          txid: vin.txid,
          vout: vin.vout,
          amount: 0,
          addresses: "Unknown",
        };
      }),
    );

    // Format vout with amount and addresses
    const formattedVout = (transaction.vout || []).map((vout) => ({
      n: vout.n,
      amount: Math.round((vout.value || 0) * 100000000), // Convert to satoshis
      addresses: vout.scriptPubKey?.address || "Unknown",
    }));

    // The stored confirmations is set once when the tx is indexed and never
    // updated, and time/blocktime are often missing. Derive both live: the
    // confirmations from the latest chain height, the time from the block.
    let confirmations = 0;
    let txTime = transaction.time || transaction.blocktime;
    if (transaction.blockheight !== undefined && transaction.blockheight !== null) {
      const [latestStats, block] = await Promise.all([
        Stats.findOne().sort({ timestamp: -1 }).select("blocks").lean(),
        txTime
          ? null
          : Block.findOne({ height: transaction.blockheight })
              .select("time")
              .lean(),
      ]);
      if (latestStats && typeof latestStats.blocks === "number") {
        confirmations = Math.max(
          0,
          latestStats.blocks - transaction.blockheight + 1,
        );
      } else {
        confirmations = transaction.confirmations || 1;
      }
      if (!txTime && block) txTime = block.time;
    }

    // Format transaction data for wallet modal
    const formattedTx = {
      txid: transaction.txid,
      total: Math.round(totalOutput * 100000000), // Convert to satoshis
      vin: formattedVin,
      vout: formattedVout,
      blockhash: transaction.blockhash,
      blockheight: transaction.blockheight,
      confirmations,
      time: txTime,
    };

    // Wrap in 'tx' object as expected by wallet modal
    res.json({ tx: formattedTx });
  } catch (error) {
    console.error("Error getting transaction:", error);
    res.status(500).json({ error: error.message });
  }
});

// =============================================================================
// END WALLET API ENDPOINTS
// =============================================================================

// Serve the main page
app.get("/", (req, res) => {
  res.sendFile(path.join(SITE_DIR, "index.html"));
});

// Client-side routes: the home page reads the id from the URL and shows the
// block, transaction or address. Only these paths fall back to index.html.
app.get(/^\/(block|tx|address)\/[^/]+\/?$/, (req, res) => {
  res.sendFile(path.join(SITE_DIR, "index.html"));
});

// Everything else that is not a file or an API route is a real 404, so
// missing pages and assets are not answered with the home page and a 200.
app.get("/{*splat}", (req, res) => {
  if (req.path.startsWith("/api/") || req.path.startsWith("/ext/")) {
    return res.status(404).json({ error: "API endpoint not found" });
  }
  if (path.extname(req.path)) {
    return res.status(404).type("text/plain").send("Not found");
  }
  res.status(404).sendFile(path.join(SITE_DIR, "404.html"));
});

// Global error handler
// Client errors (a malformed or oversized JSON body) keep their 4xx status.
app.use((err, req, res, next) => {
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error("Server error:", err.message);
  res.status(status).json({ error: status === 500 ? "Internal server error" : err.message });
});

// Start server
// Only nginx talks to this server, so listen on the loopback address only.
app.listen(PORT, "127.0.0.1", () => {
  console.log(`S256 Block Explorer API running on http://127.0.0.1:${PORT}`);
  console.log(`Connected to MongoDB`);
  console.log(`Make sure the sync service is running: npm run sync`);
});
