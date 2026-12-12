// app/stamps.js: which OP_RETURN outputs count as S256 timestamps.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { stampsOf } = require('../app/stamps');

const H1 = crypto.createHash('sha256').update('one').digest('hex');
const H2 = crypto.createHash('sha256').update('two').digest('hex');
const tx = (...hexes) => ({ vout: hexes.map((hex, n) => ({ n, value: 0, scriptPubKey: { hex } })) });

test('a stamp is exactly OP_RETURN, push 37, "S256", version 01, 32 bytes', () => {
  assert.deepEqual(stampsOf(tx(`6a255332353601${H1}`)), [H1]);
  // the node prints hex in lowercase, but uppercase is accepted all the same
  assert.deepEqual(stampsOf(tx(`6A255332353601${H1.toUpperCase()}`)), [H1]);
});

test('look-alikes are not stamps', () => {
  const notStamps = [
    `6a255332353602${H1}`, // unknown format version
    `6a245332353601${H1.slice(2)}`, // 31-byte hash
    `6a265332353601${H1}00`, // trailing byte
    `6a255332353701${H1}`, // "S257"
    `6a4c255332353601${H1}`, // same data pushed with OP_PUSHDATA1
    `6a24aa21a9ed${H1}`, // segwit witness commitment
    `0014${H1.slice(0, 40)}`, // ordinary payment
    '',
  ];
  for (const hex of notStamps) assert.deepEqual(stampsOf(tx(hex)), [], hex);
});

test('several stamps in one transaction, duplicates once, odd input tolerated', () => {
  assert.deepEqual(stampsOf(tx(`6a255332353601${H1}`, `6a255332353601${H2}`, `6a255332353601${H1}`)), [H1, H2]);
  assert.deepEqual(stampsOf({ vout: [{}, { scriptPubKey: {} }, null] }), []);
  assert.deepEqual(stampsOf({}), []);
  assert.deepEqual(stampsOf(null), []);
});
