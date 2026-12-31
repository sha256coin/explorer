// End-to-end tests: the real app/sync.js fills a throwaway MongoDB database
// from a fake node (test/helpers/fakeNode.js), then the real
// app/server-mongodb.js serves it. Both run as their own processes with
// test/helpers/noOutsideNetwork.js loaded, so nothing reaches NestEx, Live
// Coin Watch or any other outside host.
//
// Needs a MongoDB (7.0, like the server): TEST_MONGODB_URI=mongodb://127.0.0.1:27117
// Each run uses its own database and drops it afterwards.
//
// API answers are compared with test/golden/api.json. After a deliberate
// change, record them again with RECORD_GOLDEN=1 and review the diff.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const { startFakeNode, ADDRESSES, STAMPS, sha } = require('./helpers/fakeNode');

const ROOT = path.join(__dirname, '..');
const GOLDEN = path.join(__dirname, 'golden', 'api.json');
const BLOCKER = path.join(__dirname, 'helpers', 'noOutsideNetwork.js');

const BASE_URI = process.env.TEST_MONGODB_URI;
if (!BASE_URI) {
  throw new Error('Set TEST_MONGODB_URI (e.g. mongodb://127.0.0.1:27117) to a MongoDB the tests may use');
}
const DB_URI = `${BASE_URI.replace(/\/+$/, '')}/s256explorer_test_${process.pid}`;

let node;
let server;
let serverLog = '';
let base;
const syncLogs = [];

function freePort() {
  return new Promise((resolve) => {
    const probe = http.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// Every setting the explorer reads is set here, so a local .env never leaks in
// (dotenv does not override variables that already exist, even empty ones).
function env(port) {
  return {
    PATH: process.env.PATH,
    PORT: String(port || 0),
    MONGODB_URI: DB_URI,
    RPC_USER: 'test',
    RPC_PASSWORD: 'test',
    RPC_HOST: '127.0.0.1',
    RPC_PORT: String(node.port),
    TRUST_PROXY: '1',
    CORS_ORIGINS: '',
    LCW_API_KEY: '',
    NODE_ENV: 'test',
  };
}

// Starts a process and resolves once `ready` shows up in its output.
function run(script, port, ready, extraEnv = {}) {
  const child = spawn(process.execPath, ['--require', BLOCKER, path.join(ROOT, 'app', script)], {
    cwd: ROOT,
    env: { ...env(port), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      log += chunk;
      if (log.includes(ready)) resolve({ child, log: () => log });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => reject(new Error(`${script} exited (${code}) before "${ready}":\n${log}`)));
    setTimeout(() => reject(new Error(`${script} did not reach "${ready}":\n${log}`)), 30000);
  });
}

// One pass of the real sync: start it, wait for its initial sync, stop it.
async function syncOnce() {
  const { child, log } = await run('sync.js', 0, 'Initial sync complete!');
  await new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
  syncLogs.push(log());
}

test.before(async () => {
  node = await startFakeNode();
  await mongoose.connect(DB_URI);

  await syncOnce(); // chain with tip 5a
  node.reorg(); // tip 5a is replaced by 5b
  await syncOnce();

  // The sync writes stats from its 30 s loop, which the tests do not wait for.
  const Stats = require('../app/models/Stats');
  await Stats.create({
    blocks: 5,
    difficulty: 2,
    chainwork: '6'.padStart(64, '0'),
    connections: 8,
    networkhashps: 123456789,
    mempoolsize: 1,
    timestamp: new Date(Date.now() - 60 * 60 * 1000),
  });

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const started = await run('server-mongodb.js', port, 'running on');
  server = started.child;
  server.stdout.on('data', (c) => (serverLog += c));
  server.stderr.on('data', (c) => (serverLog += c));
  serverLog = started.log();
  await new Promise((r) => setTimeout(r, 500)); // let it finish connecting to MongoDB
});

test.after(async () => {
  if (server) server.kill();
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
  if (node) await node.close();
});

const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' });
const chain = () => node.chain;
const PAYMENT = sha('payment-alice-bob');

test('sync stores the chain, prevouts and a reorg', async () => {
  const Block = require('../app/models/Block');
  const Transaction = require('../app/models/Transaction');

  const live = await Block.find({ isOrphan: false }).sort({ height: 1 }).lean();
  assert.deepEqual(live.map((b) => b.height), [0, 1, 2, 3, 4, 5]);
  assert.equal(live[5].hash, sha('block-5-b'));
  assert.deepEqual(live[3].tx, [sha('coinbase-3-a'), PAYMENT]);

  const orphan = await Block.findOne({ hash: sha('block-5-a') }).lean();
  assert.equal(orphan.isOrphan, true);
  assert.equal(orphan.confirmations, -1);
  const orphanTx = await Transaction.findOne({ txid: sha('coinbase-5-a') }).lean();
  assert.equal(orphanTx.isOrphan, true);

  const payment = await Transaction.findOne({ txid: PAYMENT }).lean();
  assert.equal(payment.blockheight, 3);
  assert.equal(payment.vin[0].prevout.value, 100);
  assert.equal(payment.vin[0].prevout.scriptPubKey.address, ADDRESSES.alice);
  // 7 coinbases (0-5 plus the orphaned 5a), the payment and three stamps
  assert.equal(await Transaction.countDocuments(), 11);

  // Stamps are recorded with their transaction; ordinary transactions get no
  // stamps field at all, so the sparse index stays small.
  const stamp = await Transaction.findOne({ txid: sha('stamp-a-1') }).lean();
  assert.deepEqual(stamp.stamps, [STAMPS.fileA]);
  assert.equal('stamps' in payment, false);
  const indexes = await Transaction.collection.indexes();
  assert.ok(indexes.some((i) => i.key.stamps === 1 && i.sparse), 'sparse index on stamps');

  assert.match(syncLogs[1], /Reorg detected at height 5/);
  assert.deepEqual([...node.unknown], [], 'the fake node was asked for a method it does not know');
});

test('stamp lookup: earliest stamp wins, orphaned stamps and bad hashes are not found', async () => {
  let res = await get(`/api/stamp/${STAMPS.fileA.toUpperCase()}`);
  assert.equal(res.status, 200);
  const blocks = chain().blocks;
  assert.deepEqual(await res.json(), {
    hash: STAMPS.fileA,
    found: true,
    count: 2,
    txid: sha('stamp-a-1'),
    blockheight: 4,
    blockhash: blocks[4].hash,
    blocktime: blocks[4].time,
    mediantime: blocks[4].mediantime,
    confirmations: 2, // Stats says the tip is block 5
  });

  // FILE_B was only stamped in block 5a, which the reorg orphaned
  res = await get(`/api/stamp/${STAMPS.fileB}`);
  assert.deepEqual(await res.json(), { hash: STAMPS.fileB, found: false });

  res = await get(`/api/stamp/${sha('never-stamped')}`);
  assert.deepEqual(await res.json(), { hash: sha('never-stamped'), found: false });

  for (const bad of ['abc', 'z'.repeat(64), `${STAMPS.fileA}00`]) {
    res = await get(`/api/stamp/${bad}`);
    assert.equal(res.status, 400, bad);
  }
});

test('price comes from the fixed NestEx answer; nothing else leaves the machine', async () => {
  const res = await get('/api/price');
  assert.equal(res.status, 200);
  const price = await res.json();
  assert.equal(price.price, 0.0027);
  assert.equal(price.liquidity, 248.9);
  assert.ok(Math.abs(price.change24h - 50) < 1e-9);
  assert.ok(Math.abs(price.cap - 0.0027 * 500) < 1e-12); // 5 blocks x 100 S256
  assert.equal(price.lastTraded, undefined);

  const outside = [...serverLog.matchAll(/\[test-network\] outside request: (\S+ \S+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(outside)], ['get api.nestex.one/cg/tickers']);
  assert.ok(!syncLogs.join('').includes('[test-network]'), 'the sync tried to reach an outside host');
});

// Runs its own server, so the clock it moves does not touch the other tests.
test('when NestEx fails, the last NestEx price stays and Live Coin Watch is not asked', async () => {
  const controlFile = path.join(require('node:os').tmpdir(), `explorer-test-control-${process.pid}.json`);
  fs.writeFileSync(controlFile, JSON.stringify({ nestexDown: true }));
  const port = await freePort();
  // An LCW key is set, so a fallback to Live Coin Watch would show in the log.
  const own = await run('server-mongodb.js', port, 'running on', {
    TEST_CONTROL_FILE: controlFile,
    LCW_API_KEY: 'test-key',
  });
  const steer = async (control) => {
    fs.writeFileSync(controlFile, JSON.stringify(control));
    const seen = own.log().length;
    own.child.kill('SIGUSR2');
    while (!own.log().slice(seen).includes('[test-control]')) await new Promise((r) => setTimeout(r, 20));
  };
  const price = async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/price`);
    const body = await res.json();
    await new Promise((r) => setTimeout(r, 100)); // let its stderr lines arrive
    return { status: res.status, body };
  };
  const nestexCalls = () => own.log().split('outside request: get api.nestex.one/cg/tickers').length - 1;
  const MIN = 60 * 1000;
  try {
    // Just started, NestEx down, nothing cached yet: no price rather than a stale one.
    let r = await price();
    assert.equal(r.status, 503);

    await steer({});
    r = await price();
    assert.equal(r.status, 200);
    assert.equal(r.body.price, 0.0027);

    // The 5-minute cache has run out and NestEx is down: the last price stays.
    await steer({ nestexDown: true, clockMs: 6 * MIN });
    let calls = nestexCalls();
    r = await price();
    assert.equal(r.status, 200);
    assert.equal(r.body.price, 0.0027);
    assert.equal(nestexCalls(), calls + 1);

    // NestEx is asked again only after 30 s.
    await steer({ nestexDown: true, clockMs: 6 * MIN + 20 * 1000 });
    calls = nestexCalls();
    assert.equal((await price()).body.price, 0.0027);
    assert.equal(nestexCalls(), calls);
    await steer({ nestexDown: true, clockMs: 6 * MIN + 40 * 1000 });
    assert.equal((await price()).body.price, 0.0027);
    assert.equal(nestexCalls(), calls + 1);

    assert.ok(!own.log().includes('livecoinwatch'), 'Live Coin Watch was asked');
  } finally {
    own.child.kill();
    fs.rmSync(controlFile, { force: true });
  }
});

test('security headers, CORS and rate limit headers', async () => {
  const page = await get('/');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  assert.match(csp, /script-src-attr 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(page.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains; preload');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-powered-by'), null);
  assert.match(page.headers.get('permissions-policy'), /camera=\(\)/);

  const api = await get('/api/getblockcount', { origin: 'https://someone-else.example' });
  assert.equal(api.headers.get('access-control-allow-origin'), '*');
  assert.equal(api.headers.get('ratelimit-limit'), '1000');
});

test('server files are refused', async () => {
  for (const p of ['/.env', '/package.json', '/package-lock.json', '/app/sync.js', '/app/server-mongodb.js',
    '/app/models/Block.js', '/.git/config', '/logs/api-out-4.log']) {
    const res = await get(p);
    assert.ok([403, 404].includes(res.status), `${p} gave ${res.status}`);
  }
});

test('a malformed or oversized JSON body is a client error, not a 500', async () => {
  const post = (body) => fetch(base + '/api/search/3', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body,
  });
  const bad = await post('{not json');
  assert.equal(bad.status, 400);
  const big = await post(JSON.stringify({ x: 'a'.repeat(11 * 1024 * 1024) }));
  assert.equal(big.status, 413);
});

// ---- History of a wallet with several addresses -------------------------------

const history = (body) => fetch(base + '/api/wallet/history', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const UNUSED = 's21qunusedzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';

test('wallet history: one entry per transaction, amounts of all addresses together', async () => {
  // alice and bob as one wallet: the payment between them stays inside it.
  let res = await history({ addresses: [ADDRESSES.alice, ADDRESSES.bob, UNUSED, ADDRESSES.alice] });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const time = (n) => chain().blocks[n].time;
  assert.deepEqual(await res.json(), {
    total: 2,
    height: 5,
    used: [ADDRESSES.alice, ADDRESSES.bob],
    spent: [ADDRESSES.alice],
    transactions: [
      { txid: PAYMENT, height: 3, confirmations: 3, timestamp: time(3), coinbase: false,
        received: 9999990000, sent: 10000000000, fee: 10000, internal: true },
      { txid: sha('coinbase-1-a'), height: 1, confirmations: 5, timestamp: time(1), coinbase: true,
        received: 10000000000, sent: 0, fee: null, internal: false },
    ],
  });

  // alice alone paid somebody else; bob alone only received.
  res = await (await history({ addresses: [ADDRESSES.alice] })).json();
  assert.deepEqual([res.transactions[0].received, res.transactions[0].sent, res.transactions[0].internal], [3999990000, 10000000000, false]);
  res = await (await history({ addresses: [ADDRESSES.bob] })).json();
  assert.deepEqual([res.total, res.used, res.spent], [1, [ADDRESSES.bob], []]);
  assert.deepEqual([res.transactions[0].received, res.transactions[0].sent, res.transactions[0].internal], [6000000000, 0, false]);

  res = await (await history({ addresses: [UNUSED] })).json();
  assert.deepEqual(res, { total: 0, height: 5, used: [], spent: [], transactions: [] });
});

test('wallet history: pages do not overlap, orphaned blocks are left out', async () => {
  const all = [ADDRESSES.minerA, ADDRESSES.minerB, ADDRESSES.alice];
  const whole = await (await history({ addresses: all, limit: 100 })).json();
  assert.equal(whole.total, whole.transactions.length);
  assert.ok(!whole.transactions.some((t) => [sha('coinbase-5-a'), sha('stamp-b')].includes(t.txid)));
  // A stamp pays only its own change and an OP_RETURN of 0.
  assert.equal(whole.transactions.find((t) => t.txid === sha('stamp-a-1')).internal, true);

  const paged = [];
  for (let offset = 0; offset < whole.total; offset += 2) {
    const page = await (await history({ addresses: all, offset, limit: 2 })).json();
    assert.equal(page.total, whole.total);
    paged.push(...page.transactions);
  }
  assert.deepEqual(paged, whole.transactions);
});

test('wallet history: bad requests are refused, and no address reaches the log', async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => `s21q${String(i).padStart(38, 'z')}`);
  assert.equal((await history({ addresses: many(2000) })).status, 200);
  for (const bad of [
    {}, { addresses: [] }, { addresses: ADDRESSES.alice }, { addresses: many(2001) },
    { addresses: [{ $ne: null }] }, { addresses: ['xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz'] },
    { addresses: [ADDRESSES.alice], offset: -1 }, { addresses: [ADDRESSES.alice], limit: 101 },
    { addresses: [ADDRESSES.alice], limit: '5' }, '{not json', 'null',
  ]) {
    const res = await history(bad);
    assert.equal(res.status, 400, JSON.stringify(bad).slice(0, 80));
  }
  assert.equal((await fetch(base + '/api/wallet/history')).status, 404);
  assert.ok(!serverLog.includes(UNUSED), 'an address of a wallet was logged');
  assert.equal((await history({ addresses: [UNUSED] })).headers.get('ratelimit-limit'), '1000');
});

test('wallet history: no database query holds more than one address', async () => {
  // MongoDB writes slow queries to its log word for word. The profiler records
  // every query the same way, slow or not.
  const { db } = mongoose.connection;
  const all = [ADDRESSES.alice, ADDRESSES.bob, ADDRESSES.minerA, UNUSED];
  await db.command({ profile: 2 });
  try {
    assert.equal((await history({ addresses: all })).status, 200);
  } finally {
    await db.command({ profile: 0 });
  }
  const queries = (await db.collection('system.profile').find().toArray()).map((q) => JSON.stringify(q));
  const mentioned = queries.map((q) => all.filter((a) => q.includes(a)).length);
  assert.equal(mentioned.filter((n) => n === 1).length, 2 * all.length, 'the profiler saw the lookups');
  assert.equal(Math.max(...mentioned), 1);
});

test('the sender data check finds what is missing, and changes nothing', async () => {
  const script = fs.readFileSync(path.join(ROOT, 'tools', 'check-sender-data.js'));
  // Through stdin, as it runs on the server.
  const check = () => new Promise((resolve) => {
    const child = spawn(process.execPath, ['-'], { cwd: ROOT, env: env() });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (out += c));
    child.once('exit', (code) => resolve({ code, out }));
    child.stdin.end(script);
  });
  const txs = mongoose.connection.db.collection('transactions');
  const before = await txs.find().sort({ _id: 1 }).toArray();
  let result = await check();
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /RESULT: complete/);
  assert.deepEqual(await txs.find().sort({ _id: 1 }).toArray(), before);

  const payment = before.find((t) => t.txid === PAYMENT);
  const cases = [
    [{ $unset: { 'vin.0.prevout': '' } }, 'inputs without sender data'],
    [{ $unset: { 'vin.0.prevout.value': '' } }, 'inputs with incomplete sender data'],
    [{ $set: { 'vin.0.prevout.scriptPubKey.address': ADDRESSES.bob } }, 'inputs that differ from the output they spend'],
    [{ $set: { isOrphan: true } }, 'transactions of a block that are missing'],
  ];
  try {
    for (const [change, found] of cases) {
      await txs.updateOne({ _id: payment._id }, change);
      result = await check();
      assert.equal(result.code, 1, result.out);
      assert.match(result.out, new RegExp(`GAP  ${found}: 1\n +${PAYMENT}`));
      await txs.replaceOne({ _id: payment._id }, payment);
    }
  } finally {
    await txs.replaceOne({ _id: payment._id }, payment);
  }
});

// ---- Whose requests are counted ----------------------------------------------

test('rate limits count the visitor, behind nginx alone and behind Cloudflare', async () => {
  // The default setting, not the TRUST_PROXY=1 of the other tests.
  const port = await freePort();
  const own = await run('server-mongodb.js', port, 'Explorer API running', { TRUST_PROXY: '' });
  try {
    // What is left for the visitor nginx reports with this header.
    const left = async (forwarded, headers = {}) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/price`, {
        headers: { 'x-forwarded-for': forwarded, ...headers },
      });
      return Number(res.headers.get('ratelimit-remaining'));
    };
    const CF = '104.16.0.1';
    const CF6 = '2606:4700::1';

    // nginx alone: the last address is whoever connected.
    assert.equal(await left('198.51.100.1'), 999);
    assert.equal(await left('198.51.100.1'), 998);
    assert.equal(await left('198.51.100.2'), 999, 'another visitor');

    // Through Cloudflare: the visitor in front of it, not Cloudflare.
    assert.equal(await left(`198.51.100.1, ${CF}`), 997, 'the same visitor');
    assert.equal(await left(`198.51.100.3, ${CF}`), 999, 'another visitor, same Cloudflare address');
    assert.equal(await left(`198.51.100.3, ${CF6}`), 998, 'Cloudflare over IPv6');

    // Made up by the visitor: not believed, with or without Cloudflare.
    assert.equal(await left('203.0.113.1, 198.51.100.4'), 999);
    assert.equal(await left('203.0.113.2, 198.51.100.4'), 998);
    assert.equal(await left(`${CF}, 198.51.100.4`), 997);
    assert.equal(await left(`203.0.113.3, 198.51.100.4, ${CF}`), 996);
    assert.equal(await left('198.51.100.4', { 'cf-connecting-ip': '203.0.113.4' }), 995);

    // The wallet limit: 60 a minute for each visitor.
    const wallet = async (forwarded) => (await fetch(`http://127.0.0.1:${port}/api/wallet/history`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': forwarded },
      body: JSON.stringify({ addresses: [UNUSED] }),
    })).status;
    const many = await Promise.all(Array.from({ length: 60 }, () => wallet(`198.51.100.5, ${CF}`)));
    assert.ok(many.every((status) => status === 200));
    assert.equal(await wallet(`198.51.100.5, ${CF}`), 429);
    assert.equal(await wallet(`198.51.100.6, ${CF}`), 200, 'everybody else goes on');
  } finally {
    own.child.kill('SIGTERM');
  }
});

// ---- Recorded answers --------------------------------------------------------

const h = (n) => chain().blocks[n].hash;
const REQUESTS = () => [
  '/api/blockchain-info',
  '/api/blocks/recent',
  '/api/blocks/recent/3',
  '/api/blocks/recent/2?page=2',
  '/api/blocks/recent/abc',
  '/api/transactions/recent',
  '/api/transactions/recent/2',
  '/api/block/3',
  `/api/block/${h(3)}`,
  '/api/block/3?verbose=true',
  `/api/block/${sha('block-5-a')}`,
  '/api/block/99',
  '/api/block/3/transactions',
  `/api/tx/${PAYMENT}`,
  `/api/tx/${sha('coinbase-5-a')}`,
  `/api/tx/${sha('nope')}`,
  `/api/tx/${sha('mempool-tx')}`,
  '/api/mempool',
  '/api/search/3',
  `/api/search/${h(2)}`,
  `/api/search/${PAYMENT}`,
  `/api/search/${sha('mempool-tx')}`,
  `/api/search/${ADDRESSES.alice}`,
  '/api/search/nothing-here',
  `/api/address/${ADDRESSES.alice}/txs`,
  `/api/address/${ADDRESSES.alice}/txs?offset=1&limit=1`,
  `/api/address/${ADDRESSES.bob}/txs`,
  '/api/stats/history',
  '/api/charts/hashrate',
  '/api/charts/difficulty',
  '/api/charts/transactions',
  '/api/charts/blocksize',
  '/api/charts/blocks',
  '/api/charts/nope',
  '/api/price',
  '/api/health',
  '/api/network-health',
  '/api/getblockcount',
  '/api/getdifficulty',
  '/api/getnetworkhashps',
  '/api/getinfo',
  '/api/supply',
  '/api/holders',
  '/api/holders?limit=2',
  `/api/holders/rank?address=${ADDRESSES.alice}`,
  '/api/holders/rank?balance=50',
  '/api/holders/rank',
  '/api/peers',
  `/ext/getaddresstxs/${ADDRESSES.alice}/0/10`,
  `/ext/getaddresstxs/${ADDRESSES.bob}/0/1`,
  `/ext/gettx/${PAYMENT}`,
  `/ext/gettx/${sha('nope')}`,
  '/api/nope',
  '/ext/nope',
  '/nope',
  '/nope.js',
  '/',
  `/block/${h(3)}`,
  `/tx/${PAYMENT}`,
  `/address/${ADDRESSES.alice}`,
  `/block/${h(3)}/extra`,
  '/styles.css',
  '/static/leaflet.js',
  '/robots.txt',
  '/sitemap.xml',
  '/COIN_SUPPLY.txt',
  '/public/COIN_SUPPLY',
];

// Fields that differ on every run (database ids and write times).
const RUN_FIELDS = new Set(['_id', '__v', 'createdAt', 'updatedAt']);
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => !RUN_FIELDS.has(k)).map(([k, v]) => [k, normalize(v)]));
  }
  return value;
}

// Fields that depend on the current time (ages, "now" stamps, a warning that
// quotes the age), per path: blanked, the rest is compared exactly.
const NOW_FIELDS = {
  '/api/stats/history': ['timestamp'],
  '/api/charts/hashrate': ['timestamp'],
  '/api/charts/difficulty': ['timestamp'],
  '/api/health': ['blockAge', 'statsAge'],
  '/api/network-health': ['blockAge', 'updated', 'time', 'message'],
};
function blank(value, keys) {
  if (Array.isArray(value)) return value.map((v) => blank(v, keys));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, keys.includes(k) ? '<varies>' : blank(v, keys)]));
  }
  return value;
}

async function answer(p) {
  const res = await get(p);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  let body;
  if (type.startsWith('application/json')) body = blank(normalize(JSON.parse(text)), NOW_FIELDS[p] || []);
  else body = { sha256: crypto.createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text) };
  return { status: res.status, type, body };
}

test('API answers match the recording', async (t) => {
  const recorded = {};
  for (const p of REQUESTS()) recorded[p] = await answer(p);

  if (process.env.RECORD_GOLDEN) {
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, JSON.stringify(recorded, null, 2) + '\n');
    t.diagnostic(`recorded ${Object.keys(recorded).length} answers to ${GOLDEN}`);
    return;
  }

  const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(Object.keys(recorded).sort(), Object.keys(golden).sort(), 'the list of recorded requests changed');
  for (const p of Object.keys(golden)) {
    await t.test(p, () => assert.deepEqual(recorded[p], golden[p]));
  }
});

