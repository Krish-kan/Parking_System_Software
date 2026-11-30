const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const auth = require('../middleware/auth');
const router = express.Router();

const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 25, standardHeaders: true, legacyHeaders: false });

function tokenFor(user) {
  return jwt.sign({
    user_id: user.user_id, username: user.username,
    email: user.email, user_type: user.user_type
  }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

router.post('/register', authLimit, async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const phone = String(req.body.phone || '').trim() || null;
    if (!username || !email || password.length < 8) {
      return res.status(400).json({ error: 'Username, valid email and password of at least 8 characters are required.' });
    }
    // Public signup can only create normal user accounts; admin accounts are provisioned from environment variables.
    const hash = await bcrypt.hash(password, 12);
    const result = await db.query(
      'INSERT INTO users (username,email,password_hash,phone,user_type) VALUES ($1,$2,$3,$4,$5) RETURNING user_id,username,email,user_type',
      [username, email, hash, phone, 'user']
    );
    const user = result.rows[0];
    return res.status(201).json({ success: true, token: tokenFor(user), user });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Email already exists' });
    console.error('[auth/register]', err.message);
    return res.status(500).json({ error: 'Unable to register account' });
  }
});

router.post('/login', authLimit, async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const result = await db.query('SELECT user_id,username,email,password_hash,user_type FROM users WHERE email=$1', [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const safeUser = { user_id: user.user_id, username: user.username, email: user.email, user_type: user.user_type };
    return res.json({ success: true, token: tokenFor(safeUser), user: safeUser });
  } catch (err) {
    console.error('[auth/login]', err.message);
    return res.status(500).json({ error: 'Unable to sign in' });
  }
});

router.get('/profile', auth(), async (req, res) => {
  try {
    const result = await db.query(
      'SELECT user_id,username,email,phone,user_type,created_at FROM users WHERE user_id=$1',
      [req.user.user_id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Unable to load profile' });
  }
});

module.exports = router;