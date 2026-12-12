const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  txid: {
    type: String,
    required: true,
    unique: true
  },
  hash: String,
  version: Number,
  size: Number,
  vsize: Number,
  weight: Number,
  locktime: Number,
  blockhash: String,
  blockheight: {
    type: Number,
    index: true
  },
  confirmations: Number,
  isOrphan: {
    type: Boolean,
    default: false,
    index: true
  },
  time: {
    type: Number,
    index: true
  },
  blocktime: Number,
  vin: [{
    txid: String,
    vout: Number,
    scriptSig: mongoose.Schema.Types.Mixed,
    txinwitness: [String],
    sequence: Number,
    coinbase: String,
    prevout: mongoose.Schema.Types.Mixed
  }],
  vout: [{
    value: Number,
    n: Number,
    scriptPubKey: mongoose.Schema.Types.Mixed
  }],
  hex: String,
  // SHA-256 hashes timestamped by this transaction (see app/stamps.js). Left
  // out entirely (not an empty array) on ordinary transactions, so the sparse
  // index below only holds the few transactions that carry a stamp.
  stamps: {
    type: [String],
    default: undefined
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Indexes for efficient queries (txid already indexed via unique: true)
transactionSchema.index({ blockhash: 1 });
transactionSchema.index({ blockheight: -1 });
transactionSchema.index({ time: -1 });
transactionSchema.index({ 'vout.scriptPubKey.address': 1 });
transactionSchema.index({ 'vin.prevout.scriptPubKey.address': 1 });
transactionSchema.index({ 'vin.txid': 1 });
transactionSchema.index({ stamps: 1 }, { sparse: true });

module.exports = mongoose.model('Transaction', transactionSchema);
