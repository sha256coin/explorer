// A fake S256 node for the tests: a small fixed chain served over JSON-RPC,
// so the real sync.js and server can run against it. Everything is
// deterministic (hashes are sha256 of fixed strings), so API answers can be
// compared between runs.
const crypto = require('node:crypto');
const http = require('node:http');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const ADDRESSES = {
  minerA: 's21qminerazzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzza',
  minerB: 's21qminerbzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzb',
  alice: 's21qalicezzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
  bob: 's21qbobzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
  carol: 's21qcarolzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
};

const out = (n, value, address) => ({
  value,
  n,
  scriptPubKey: { asm: `0 ${sha(address).slice(0, 40)}`, hex: `0014${sha(address).slice(0, 40)}`, address, type: 'witness_v0_keyhash' },
});

// Hashes of two "files" stamped on the fake chain (see app/stamps.js):
// FILE_A in block 4 and again in tip 5b, FILE_B only in tip 5a, which the
// reorg orphans.
const STAMPS = { fileA: sha('stamped-file-a'), fileB: sha('stamped-file-b') };

function stampTx(name, spent, hash) {
  const txid = sha(name);
  return {
    txid,
    hash: sha(`${name}-wtx`),
    version: 2,
    size: 200,
    vsize: 119,
    weight: 476,
    locktime: 0,
    vin: [{ txid: spent, vout: 0, scriptSig: { asm: '', hex: '' }, txinwitness: ['3044ee', '02ff'], sequence: 4294967293 }],
    vout: [
      { value: 0, n: 0, scriptPubKey: { asm: `OP_RETURN 5332353601${hash}`, hex: `6a255332353601${hash}`, type: 'nulldata' } },
      out(1, 99.9999, ADDRESSES.minerA),
    ],
  };
}

function coinbase(height, variant, address) {
  const txid = sha(`coinbase-${height}-${variant}`);
  return {
    txid,
    hash: txid,
    version: 2,
    size: 120,
    vsize: 120,
    weight: 480,
    locktime: 0,
    vin: [{ coinbase: `03${height.toString(16).padStart(6, '0')}`, sequence: 4294967295 }],
    vout: [out(0, 100, address)],
  };
}

// Blocks 0..5. Block 3 also holds a payment: alice's coinbase from block 1
// (100) pays bob 60, 39.9999 comes back to alice as change, 0.0001 fee.
// variant "b" replaces only the tip (block 5): a one-block reorg.
function buildChain(variant = 'a') {
  const blocks = [];
  const txs = new Map();
  const TIP = 5;
  for (let h = 0; h <= TIP; h++) {
    const v = h === TIP ? variant : 'a';
    const miner = h === 1 ? ADDRESSES.alice : h === TIP && variant === 'b' ? ADDRESSES.minerB : ADDRESSES.minerA;
    const blockTxs = [coinbase(h, v, miner)];
    if (h === 3) {
      const spent = sha('coinbase-1-a');
      const txid = sha('payment-alice-bob');
      blockTxs.push({
        txid,
        hash: sha('payment-alice-bob-wtx'),
        version: 2,
        size: 222,
        vsize: 141,
        weight: 561,
        locktime: 2,
        vin: [{ txid: spent, vout: 0, scriptSig: { asm: '', hex: '' }, txinwitness: ['3044aa', '02bb'], sequence: 4294967293 }],
        vout: [out(0, 60, ADDRESSES.bob), out(1, 39.9999, ADDRESSES.alice)],
      });
    }
    if (h === 4) blockTxs.push(stampTx('stamp-a-1', sha('coinbase-0-a'), STAMPS.fileA));
    if (h === TIP && variant === 'b') blockTxs.push(stampTx('stamp-a-2', sha('coinbase-4-a'), STAMPS.fileA));
    if (h === TIP && variant === 'a') blockTxs.push(stampTx('stamp-b', sha('coinbase-3-a'), STAMPS.fileB));
    for (const tx of blockTxs) txs.set(tx.txid, tx);
    blocks.push({
      hash: sha(`block-${h}-${v}`),
      height: h,
      version: 536870912,
      merkleroot: sha(`merkle-${h}-${v}`),
      time: 1796000000 + h * 1200,
      mediantime: 1796000000 + h * 1200 - 600,
      nonce: 1000 + h,
      bits: '1d00ffff',
      difficulty: 1.5 + h / 10,
      chainwork: (h + 1).toString(16).padStart(64, '0'),
      nTx: blockTxs.length,
      size: 300 + blockTxs.length * 100,
      strippedsize: 250,
      weight: 1200,
      tx: blockTxs,
    });
  }
  blocks.forEach((b, i) => {
    if (i > 0) b.previousblockhash = blocks[i - 1].hash;
    if (i < blocks.length - 1) b.nextblockhash = blocks[i + 1].hash;
    b.confirmations = TIP - b.height + 1;
    for (const tx of b.tx) Object.assign(txs.get(tx.txid), { blockhash: b.hash, blocktime: b.time, time: b.time });
  });

  // One payment waiting in the mempool: block 2's coinbase (minerA) pays carol.
  const mempoolTx = {
    txid: sha('mempool-tx'),
    hash: sha('mempool-tx-w'),
    version: 2,
    size: 222,
    vsize: 141,
    weight: 561,
    locktime: TIP,
    vin: [{ txid: sha('coinbase-2-a'), vout: 0, scriptSig: { asm: '', hex: '' }, txinwitness: ['3044cc', '02dd'], sequence: 4294967293 }],
    vout: [out(0, 99.9998, ADDRESSES.carol)],
  };
  txs.set(mempoolTx.txid, mempoolTx);
  return { blocks, txs, mempoolTx, tip: TIP };
}

function startFakeNode() {
  let chain = buildChain('a');
  const calls = [];
  const unknown = new Set();

  const methods = {
    getblockhash: ([h]) => chain.blocks[h]?.hash ?? null,
    getblock: ([hash, verbosity]) => {
      const b = chain.blocks.find((x) => x.hash === hash);
      if (!b) return null;
      return verbosity === 2 ? structuredClone(b) : { ...structuredClone(b), tx: b.tx.map((t) => t.txid) };
    },
    getrawtransaction: ([txid]) => {
      const tx = chain.txs.get(txid);
      if (!tx) throw Object.assign(new Error('No such mempool or blockchain transaction'), { code: -5 });
      return structuredClone(tx);
    },
    getblockchaininfo: () => ({
      chain: 'main',
      blocks: chain.tip,
      headers: chain.tip,
      bestblockhash: chain.blocks[chain.tip].hash,
      difficulty: chain.blocks[chain.tip].difficulty,
      chainwork: chain.blocks[chain.tip].chainwork,
    }),
    getnetworkinfo: () => ({ version: 310000, subversion: '/S256:3.1.0/', connections: 8 }),
    getmininginfo: () => ({ blocks: chain.tip, difficulty: 2, networkhashps: 123456789, next: { difficulty: 2.5 } }),
    getmempoolinfo: () => ({ size: 1, bytes: 222 }),
    getmempoolentry: ([txid]) => {
      if (txid !== chain.mempoolTx.txid) throw Object.assign(new Error('Transaction not in mempool'), { code: -5 });
      return { vsize: 141, weight: 561, time: 1796006500, height: chain.tip, fees: { base: 0.0002 } };
    },
    getrawmempool: ([verbose]) => (verbose
      ? { [chain.mempoolTx.txid]: { vsize: 141, weight: 561, time: 1796006500, fees: { base: 0.0002 } } }
      : [chain.mempoolTx.txid]),
    getpeerinfo: () => [
      { id: 1, addr: '192.0.2.10:25333', subver: '/S256:3.1.0/', version: 70016, inbound: false, conntime: 1796000000, pingtime: 0.05, synced_blocks: chain.tip },
      { id: 2, addr: '198.51.100.20:25333', subver: '/S256:3.0.0/', version: 70016, inbound: true, conntime: 1796000100, pingtime: 0.08, synced_blocks: chain.tip },
    ],
    getblockcount: () => chain.tip,
    getdifficulty: () => chain.blocks[chain.tip].difficulty,
    getnetworkhashps: () => 123456789,
  };

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { method, params = [], id } = JSON.parse(body || '{}');
      calls.push(method);
      res.setHeader('content-type', 'application/json');
      if (!methods[method]) {
        unknown.add(method);
        res.statusCode = 500;
        return res.end(JSON.stringify({ result: null, error: { code: -32601, message: 'Method not found' }, id }));
      }
      try {
        res.end(JSON.stringify({ result: methods[method](params), error: null, id }));
      } catch (err) {
        res.statusCode = 500;
        res.end(JSON.stringify({ result: null, error: { code: err.code || -1, message: err.message }, id }));
      }
    });
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    calls,
    unknown,
    get chain() { return chain; },
    reorg() { chain = buildChain('b'); },
    close: () => new Promise((r) => server.close(r)),
  })));
}

module.exports = { startFakeNode, buildChain, ADDRESSES, STAMPS, sha };
