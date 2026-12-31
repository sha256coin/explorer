// Is the sender data of every transaction in the database? The wallet history
// (app/walletHistory.js) sees a payment out of a wallet only through it.
//
//   node tools/check-sender-data.js                     (in the explorer folder)
//   ssh <server> 'cd ~/explorer && node -' < tools/check-sender-data.js
//
// Read only: it changes nothing in the database or the node, and prints no
// passwords. Exit code 0: complete, 1: gaps, 2: could not check.
const path = require("path");
const root = process.cwd();
require("dotenv").config({ path: path.join(root, ".env"), quiet: true });
const mongoose = require("mongoose");
const axios = require("axios");

const SAMPLE = Number(process.env.SAMPLE || 300); // transactions compared with the node
const env = process.env;
const sats = (v) => Math.round(Number(v) * 1e8);
const addressOf = (o) => o?.scriptPubKey?.address;
const same = (a, b) =>
  sats(a.value) === sats(b.value) &&
  addressOf(a) === addressOf(b) &&
  a.scriptPubKey?.hex === b.scriptPubKey?.hex;

async function rpc(method, params) {
  const { data } = await axios.post(
    `http://${env.RPC_HOST || "127.0.0.1"}:${env.RPC_PORT || "25332"}`,
    { jsonrpc: "1.0", id: "check", method, params },
    { auth: { username: env.RPC_USER, password: env.RPC_PASSWORD }, timeout: 30000 },
  );
  return data.result;
}

const problems = [];
function report(title, list) {
  console.log(`${list.length === 0 ? "ok  " : "GAP "} ${title}: ${list.length}`);
  for (const line of list.slice(0, 20)) console.log(`       ${line}`);
  if (list.length > 20) console.log(`       ... and ${list.length - 20} more`);
  if (list.length) problems.push(title);
}

async function main() {
  await mongoose.connect(env.MONGODB_URI || "mongodb://localhost:27017/s256explorer", {
    autoIndex: false,
    autoCreate: false,
  });
  const { db } = mongoose.connection;
  const blocks = await db
    .collection("blocks")
    .find({ isOrphan: { $ne: true } }, { projection: { height: 1, hash: 1, tx: 1 } })
    .sort({ height: 1 })
    .toArray();
  const txs = new Map();
  const cursor = db.collection("transactions").find(
    { isOrphan: { $ne: true } },
    { projection: { txid: 1, blockheight: 1, "vin.coinbase": 1, "vin.txid": 1, "vin.vout": 1, "vin.prevout": 1, vout: 1 } },
  );
  for await (const t of cursor) txs.set(t.txid, t);

  const paying = [...txs.values()].filter((t) => !(t.vin || []).some((i) => i.coinbase));
  const tip = blocks.length ? blocks[blocks.length - 1].height : -1;
  console.log(`blocks up to ${tip}, ${txs.size} transactions, ${paying.length} of them not coinbase`);

  // 1. Sender data of every input.
  const missing = [];
  const incomplete = [];
  const different = [];
  let inputs = 0;
  for (const t of paying) {
    if (!t.vin?.length) missing.push(`${t.txid} (block ${t.blockheight}) has no inputs`);
    for (const input of t.vin || []) {
      inputs++;
      const where = `${t.txid} (block ${t.blockheight}) input ${input.txid}:${input.vout}`;
      const paid = txs.get(input.txid)?.vout?.find((o) => o.n === input.vout);
      if (!input.prevout) missing.push(where);
      else if (input.prevout.value === undefined || !input.prevout.scriptPubKey) incomplete.push(where);
      else if (!paid || !same(paid, input.prevout)) different.push(where);
    }
  }
  console.log(`${inputs} inputs checked`);
  report("inputs without sender data", missing);
  report("inputs with incomplete sender data", incomplete);
  report("inputs that differ from the output they spend", different);

  // 2. Nothing missing around them.
  const heights = new Set(blocks.map((b) => b.height));
  report("missing blocks", Array.from({ length: tip + 1 }, (_, h) => h).filter((h) => !heights.has(h)).map(String));
  report("heights with two valid blocks", blocks.length === heights.size ? [] : ["see blocks"]);
  const listed = new Set();
  const lost = [];
  for (const b of blocks) {
    for (const txid of b.tx || []) {
      listed.add(txid);
      if (txs.get(txid)?.blockheight !== b.height) lost.push(`${txid} (block ${b.height})`);
    }
  }
  report("transactions of a block that are missing", lost);
  // A block that arrived during the check is not in the list of blocks yet.
  report(
    "transactions in no valid block",
    [...txs.values()].filter((t) => !listed.has(t.txid) && t.blockheight <= tip).map((t) => t.txid),
  );

  // 3. A random sample against the node.
  for (let i = paying.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [paying[i], paying[j]] = [paying[j], paying[i]];
  }
  const sample = paying.slice(0, SAMPLE);
  const wrong = [];
  const known = new Map();
  const fromNode = async (txid) => {
    if (!known.has(txid)) known.set(txid, await rpc("getrawtransaction", [txid, true]));
    return known.get(txid);
  };
  for (const t of sample) {
    const real = await fromNode(t.txid);
    let ok = real.vin.length === t.vin.length && real.vout.length === t.vout.length;
    for (let i = 0; ok && i < real.vin.length; i++) {
      const spends = real.vin[i];
      const output = (await fromNode(spends.txid)).vout.find((o) => o.n === spends.vout);
      ok = t.vin[i].txid === spends.txid && t.vin[i].vout === spends.vout &&
        Boolean(t.vin[i].prevout) && same(t.vin[i].prevout, output);
    }
    for (let i = 0; ok && i < real.vout.length; i++) ok = same(real.vout[i], t.vout[i]);
    if (!ok) wrong.push(`${t.txid} (block ${t.blockheight})`);
  }
  console.log(`${sample.length} transactions compared with the node`);
  report("transactions that differ from the node", wrong);
  const nodeTip = await rpc("getblockcount", []);
  console.log(`the node is at block ${nodeTip}`);
  const off = [];
  for (const b of blocks.filter((x) => x.height % 500 === 0 || x.height > tip - 5)) {
    if ((await rpc("getblockhash", [b.height])) !== b.hash) off.push(`block ${b.height}`);
  }
  report("blocks that differ from the node (every 500th and the last 5)", off);

  // 4. Settings that matter for the wallet history.
  console.log(`TRUST_PROXY in .env: ${!env.TRUST_PROXY ? "not set" : /^\d+$/.test(env.TRUST_PROXY) ? `${env.TRUST_PROXY} hop(s)` : "a list"}`);
  try {
    const p = await db.command({ profile: -1 });
    console.log(`MongoDB logs queries from ${p.slowms} ms, profiler level ${p.was}`);
  } catch {
    console.log("MongoDB: log settings not readable with this user");
  }
  console.log(problems.length ? `\nRESULT: gaps in ${problems.length} check(s)` : "\nRESULT: complete");
}

main()
  .then(() => (process.exitCode = problems.length ? 1 : 0))
  // The message only: the whole error would hold the connection settings.
  .catch((error) => {
    console.log(`could not check: ${error.code || error.name}`);
    process.exitCode = 2;
  })
  .finally(() => mongoose.disconnect());
