// S256 timestamps (sha256coin.eu/timestamp).
//
// A timestamp is an OP_RETURN output carrying exactly 37 bytes:
//   "S256" (53 32 35 36) + format version 01 + the 32-byte SHA-256 of a file.
// As a scriptPubKey that is: 6a (OP_RETURN) 25 (push 37 bytes) 5332353601 <64 hex>.
// Anything else (other lengths, other versions, extra pushes) is not a stamp.
const STAMP_SCRIPT = /^6a255332353601([0-9a-f]{64})$/;

// The SHA-256 hashes stamped by a transaction, lowercase hex, without
// duplicates, in output order. Empty when the transaction holds no stamp.
function stampsOf(tx) {
  const found = [];
  for (const output of (tx && tx.vout) || []) {
    const hex = output && output.scriptPubKey && output.scriptPubKey.hex;
    if (typeof hex !== "string") continue;
    const match = STAMP_SCRIPT.exec(hex.toLowerCase());
    if (match && !found.includes(match[1])) found.push(match[1]);
  }
  return found;
}

module.exports = { STAMP_SCRIPT, stampsOf };
