// History of a wallet with several addresses: POST /api/wallet/history
//   in:  { "addresses": ["s21q...", ...], "offset": 0, "limit": 50 }
//   out: { total, height, used, spent, transactions }
// `used` lists the addresses that ever received coins, `spent` those that ever
// paid. Each transaction is listed once, with the amounts of all the given
// addresses together, in satoshis. Confirmed transactions only.
const Block = require("./models/Block");
const Transaction = require("./models/Transaction");

const MAX_ADDRESSES = 2000; // two per payment: a wallet with about 1000 payments
const MAX_LIMIT = 100;
const ADDRESS = /^(s21[a-z0-9]{11,87}|[1-9A-HJ-NP-Za-km-z]{26,36})$/;

const IN = "vout.scriptPubKey.address";
const OUT = "vin.prevout.scriptPubKey.address";
const sats = (value) => Math.round(Number(value || 0) * 1e8);

/** The checked request, or { error } with a text for the caller. */
function parseRequest(body) {
  const { addresses, offset = 0, limit = 50 } = body || {};
  if (!Array.isArray(addresses) || addresses.length === 0) {
    return { error: "addresses must be a list with at least one address" };
  }
  if (addresses.length > MAX_ADDRESSES) {
    return { error: `At most ${MAX_ADDRESSES} addresses per request` };
  }
  // Strings only: an object here would be a MongoDB operator.
  if (!addresses.every((a) => typeof a === "string" && ADDRESS.test(a))) {
    return { error: "addresses must hold plain S256 addresses only" };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return { error: "offset must be a whole number from 0" };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: `limit must be a whole number from 1 to ${MAX_LIMIT}` };
  }
  return { addresses: [...new Set(addresses)], offset, limit };
}

// One indexed lookup per address that stops at the first match, so an address
// with thousands of transactions costs no more than an unused one.
async function seenIn(field, addresses) {
  const found = await Promise.all(
    addresses.map((a) => Transaction.exists({ [field]: a, isOrphan: false })),
  );
  return addresses.filter((_, i) => found[i]);
}

function summarize(tx, own, height, blockTime) {
  const vin = tx.vin || [];
  const vout = tx.vout || [];
  const coinbase = vin.some((i) => i.coinbase);
  const isOwn = (output) => own.has(output?.scriptPubKey?.address);
  const total = (outputs) => outputs.reduce((sum, o) => sum + sats(o.value), 0);

  const spent = vin.map((i) => i.prevout);
  const inputsKnown = !coinbase && spent.every(Boolean);
  return {
    txid: tx.txid,
    height: tx.blockheight,
    confirmations: height - tx.blockheight + 1,
    timestamp: tx.time || tx.blocktime || blockTime || 0,
    coinbase,
    received: total(vout.filter(isOwn)),
    sent: total(spent.filter(isOwn)),
    fee: inputsKnown ? total(spent) - total(vout) : null,
    // Nothing came from or went to anybody else.
    internal:
      inputsKnown &&
      spent.every(isOwn) &&
      vout.every((o) => isOwn(o) || sats(o.value) === 0),
  };
}

async function walletHistory({ addresses, offset, limit }) {
  const mine = {
    isOrphan: false,
    $or: [{ [IN]: { $in: addresses } }, { [OUT]: { $in: addresses } }],
  };
  const [used, spent, total, page, tip] = await Promise.all([
    seenIn(IN, addresses),
    seenIn(OUT, addresses),
    Transaction.countDocuments(mine),
    // _id as well: transactions of one block must not change places between pages.
    Transaction.find(mine)
      .select("_id")
      .sort({ blockheight: -1, _id: -1 })
      .skip(offset)
      .limit(limit)
      .lean(),
    Block.findOne({ isOrphan: false }).sort({ height: -1 }).select("height").lean(),
  ]);

  const docs = await Transaction.find({ _id: { $in: page.map((t) => t._id) } })
    .select("txid blockheight time blocktime vin.coinbase vin.prevout vout")
    .lean();
  const blocks = await Block.find({
    isOrphan: false,
    height: { $in: [...new Set(docs.map((t) => t.blockheight))] },
  })
    .select("height time")
    .lean();

  const byId = new Map(docs.map((t) => [String(t._id), t]));
  const blockTimes = new Map(blocks.map((b) => [b.height, b.time]));
  const own = new Set(addresses);
  const height = tip ? tip.height : 0;
  return {
    total,
    height,
    used,
    spent,
    transactions: page
      .map((t) => byId.get(String(t._id)))
      .filter(Boolean)
      .map((tx) => summarize(tx, own, height, blockTimes.get(tx.blockheight))),
  };
}

module.exports = { parseRequest, walletHistory, MAX_ADDRESSES };
