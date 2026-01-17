const mongoose = require('mongoose');

const WithdrawalSchema = new mongoose.Schema({
    id: String,
    userId: String,
    username: String,
    amount: Number,
    type: String, // 'CRYPTO' or 'POST'
    details: String,
    status: { type: String, default: 'PENDING' },
    date: { type: Date, default: Date.now }
});

const UserSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    balance: { type: Number, default: 0 },
    package: { type: String, default: 'STARTER' },
    pendingPackage: { type: String, default: null },
    isAdmin: { type: Boolean, default: false },
    startDate: { type: Date, default: Date.now },
    simulation: {
        isActive: { type: Boolean, default: false },
        tradingPair: { type: String, default: 'GOLD' },
        dailyProfitTarget: { type: Number, default: 50 },
        onTrendChange: { type: Boolean, default: false } // Just for schema flexibility, usually logic handled in FE
    },
    lastClaimTime: { type: Date, default: Date.now }, // For 2h activity check
    withdrawals: [WithdrawalSchema]
}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);
