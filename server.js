require('dotenv').config();
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config();

const app = express();
app.use(express.json());
app.use(cors());

// --- MongoDB Connection ---
mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/hustler')
    .then(() => console.log('MongoDB Connected'))
    .catch(err => console.log(err));

// Middleware
app.use(express.json());
app.use(cors());

// Serve Static Assets (Frontend)
app.use(express.static(path.join(__dirname, '../client/dist')));

const SECRET = process.env.SECRET || 'hustler_secret_key_123';

// --- Auth Middleware ---
const auth = (req, res, next) => {
    const token = req.header('x-auth-token');
    if (!token) return res.status(401).json({ msg: 'No token, authorization denied' });
    try {
        const decoded = jwt.verify(token, SECRET);
        req.user = decoded;
        next();
    } catch (e) {
        res.status(400).json({ msg: 'Token is not valid' });
    }
};

// --- Routes ---

// Login
app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body;
    try {
        const user = await User.findOne({ username });
        if (!user) return res.status(400).json({ msg: 'Invalid credentials' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ msg: 'Invalid credentials' });

        const payload = { user: { id: user.id, isAdmin: user.isAdmin } };
        jwt.sign(payload, SECRET, { expiresIn: '24h' }, (err, token) => {
            if (err) throw err;
            res.json({
                token, user: {
                    id: user.id,
                    username: user.username,
                    balance: user.balance,
                    isAdmin: user.isAdmin,
                    package: user.package,
                    pendingPackage: user.pendingPackage,
                    simulation: user.simulation,
                    withdrawals: user.withdrawals,
                    startDate: user.startDate,
                    lastClaimTime: user.lastClaimTime || new Date() // Fallback
                }
            });
        });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Load User
app.get('/api/auth/me', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.user.id).select('-password');

        // Fix: If lastClaimTime is missing, Save it so it doesn't reset every request
        if (!user.lastClaimTime) {
            user.lastClaimTime = user.startDate || new Date();
            await user.save();
        }

        res.json({
            ...user._doc,
            lastClaimTime: user.lastClaimTime
        });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Sync Balance (Simulation)
app.post('/api/user/sync-balance', auth, async (req, res) => {
    try {
        const { balance } = req.body;
        await User.findByIdAndUpdate(req.user.user.id, { balance });
        res.json({ msg: 'Synced' });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Request Package Change
app.post('/api/user/request-package', auth, async (req, res) => {
    try {
        const { package: newPackage } = req.body;
        await User.findByIdAndUpdate(req.user.user.id, { pendingPackage: newPackage });
        res.json({ msg: 'Package change requested' });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Claim Activity (2 Hour Reset)
app.post('/api/user/claim', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.user.id);
        const now = new Date();
        const lastClaim = new Date(user.lastClaimTime || now);
        const targetTime = new Date(lastClaim.getTime() + (2 * 60 * 60 * 1000));

        let penaltyAmount = 0;
        if (now > targetTime) {
            const diffMinutes = Math.floor((now - targetTime) / 60000);
            penaltyAmount = Math.floor(diffMinutes / 10) * 2;
            if (penaltyAmount > 0) user.balance = Math.max(0, user.balance - penaltyAmount);
        }

        user.lastClaimTime = now;
        await user.save();
        res.json({ success: true, penalty: penaltyAmount, balance: user.balance, lastClaimTime: now });
    } catch (err) { res.status(500).send('Server Error'); }
});

// Admin: Get All Users
app.get('/api/admin/users', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        const users = await User.find().select('-password');
        res.json(users);
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Admin: Create User
app.post('/api/admin/user', auth, async (req, res) => {
    try { // Check Admin first
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        const { username, password, balance, package: plan } = req.body;
        let user = await User.findOne({ username });
        if (user) return res.status(400).json({ msg: 'User already exists' });

        user = new User({
            username,
            password: bcrypt.hashSync(password, 10),
            balance: parseFloat(balance) || 0,
            package: plan || 'STARTER',
            isAdmin: false,
            simulation: { isActive: false, tradingPair: 'GOLD', dailyProfitTarget: 50 },
            startDate: new Date()
        });

        await user.save();
        res.json(user);
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Admin: Update User
app.put('/api/admin/user/:id', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        const updates = req.body;
        const userToUpdate = await User.findById(req.params.id);
        if (!userToUpdate) return res.status(404).json({ msg: 'User not found' });

        // Handle Password
        if (updates.password && updates.password.trim() !== "") {
            updates.password = bcrypt.hashSync(updates.password, 10);
        } else {
            delete updates.password; // Don't overwrite with empty string
        }

        // Handle Simulation Merge
        if (updates.simulation) {
            updates.simulation = { ...userToUpdate.simulation, ...updates.simulation };
        }

        const updatedUser = await User.findByIdAndUpdate(req.params.id, { $set: updates }, { new: true }).select('-password');
        res.json(updatedUser);
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Admin: Delete User
app.delete('/api/admin/user/:id', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        await User.findByIdAndDelete(req.params.id);
        res.json({ msg: 'User deleted' });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Serve React App (Catch-All)
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../client/dist/index.html'));
});


// Reset User Month (Admin)
app.post('/api/admin/reset-user/:id', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin.isAdmin) return res.status(403).json({ msg: 'Access Denied' });

        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ msg: 'User not found' });

        user.balance = 0;
        user.startDate = new Date();
        user.lastClaimTime = new Date();
        // user.withdrawals = []; // Optional: Clear history? User didn't ask, so keep history.

        await user.save();
        res.json({ msg: 'User Month Reset Successfully' });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Admin: Approve/Reject Package Change
app.post('/api/admin/approve-package/:id', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        const { action } = req.body;
        const user = await User.findById(req.params.id);

        if (!user) return res.status(404).json({ msg: 'User not found' });

        if (action === 'APPROVE') {
            user.package = user.pendingPackage;
            user.pendingPackage = null;
        } else if (action === 'REJECT') {
            user.pendingPackage = null;
        }

        await user.save();
        res.json({ msg: `Package request ${action}D` });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Withdraw: Request
app.post('/api/withdraw/request', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.user.id);
        const { amount, type, details } = req.body;

        if (amount > user.balance) return res.status(400).json({ msg: 'Insufficient balance' });

        const newWithdrawal = {
            userId: user.id,
            username: user.username,
            amount: parseFloat(amount),
            type,
            details,
            status: 'PENDING'
        };

        user.withdrawals.push(newWithdrawal);
        user.balance -= parseFloat(amount); // Deduct balance
        await user.save();

        res.json(newWithdrawal);
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Admin: Get withdrawals
app.get('/api/admin/withdrawals', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        // Aggregate withdrawals from all users
        // This is a bit heavy for scaling but okay for small app. 
        // Better: Create separate Withdrawal Collection. But sticking to embedded for simplicity as requested.
        const users = await User.find({ 'withdrawals.0': { $exists: true } });
        let allWithdrawals = [];
        users.forEach(u => {
            u.withdrawals.forEach(w => {
                allWithdrawals.push({
                    id: w._id, // Mongoose generates subdoc _id
                    userId: u._id,
                    username: u.username,
                    amount: w.amount,
                    type: w.type,
                    details: w.details,
                    status: w.status,
                    date: w.date
                });
            });
        });

        res.json(allWithdrawals.sort((a, b) => new Date(b.date) - new Date(a.date)));
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

// Admin: Approve/Reject
app.post('/api/admin/withdraw/:id', auth, async (req, res) => {
    try {
        const admin = await User.findById(req.user.user.id);
        if (!admin || !admin.isAdmin) return res.status(403).json({ msg: 'Admin access only' });

        const { action } = req.body;

        // Find user with this withdrawal
        const user = await User.findOne({ 'withdrawals._id': req.params.id });
        if (!user) return res.status(404).json({ msg: 'Withdrawal not found' });

        const withdrawal = user.withdrawals.id(req.params.id);
        if (action === 'APPROVE') {
            withdrawal.status = 'APPROVED';
        } else if (action === 'REJECT') {
            withdrawal.status = 'REJECTED';
            user.balance += withdrawal.amount; // Refund
        }

        await user.save();
        res.json({ msg: `Withdrawal ${action}D` });
    } catch (err) {
        console.error(err);
        res.status(500).send('Server Error');
    }
});

const PORT = 5000;
app.listen(PORT, () => console.log(`Server started on port ${PORT}`));
