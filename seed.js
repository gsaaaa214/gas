const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
require('dotenv').config();
const User = require('./models/User');

mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/hustler')
    .then(() => console.log('MongoDB Connected for Seeding'))
    .catch(err => {
        console.error(err);
        process.exit(1);
    });

const seed = async () => {
    try {
        // Check if admin exists
        const adminExists = await User.findOne({ username: 'admin' });
        if (adminExists) {
            console.log('Admin already exists.');
            process.exit();
        }

        const admin = new User({
            username: 'admin',
            password: bcrypt.hashSync('admin123', 10),
            balance: 1000,
            isAdmin: true,
            package: 'ELITE',
            simulation: { isActive: true, tradingPair: 'GOLD' }
        });

        await admin.save();
        console.log('Admin User Created (username: admin, password: admin123)');
        process.exit();
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
};

seed();
