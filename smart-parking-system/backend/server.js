require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const fs = require('fs');
const db = require('./db');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
}

const app = express();
const server = http.createServer(app);
const { Server } = require('socket.io');
const io = new Server(server, { cors: { origin: process.env.CORS_ORIGIN || '*' } });
app.set('io', io);
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/health/ready', async (_req, res) => {
  try { await db.query('SELECT 1'); res.json({ status: 'ok', database: 'ok' }); }
  catch { res.status(503).json({ status: 'error', database: 'unavailable' }); }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/lots', require('./routes/lots'));
app.use('/api/reservations', require('./routes/reservations'));
app.use('/api/payments', require('./routes/payments'));
app.use('/api/qr', require('./routes/qr'));

const frontendDir = path.join(__dirname, '../frontend');
app.use(express.static(frontendDir));
app.get('/', (_req, res) => res.sendFile(path.join(frontendDir, 'index.html')));
app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) return res.status(400).json({ error: 'Malformed JSON request' });
  console.error('[server]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

async function start() {
  if (process.env.AUTO_INIT_DB !== 'false') {
    const schema = fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8');
    await db.query(schema);
    const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (email && password) {
      const bcrypt = require('bcryptjs');
      const hash = await bcrypt.hash(password, 12);
      await db.query(
        "INSERT INTO users (username,email,password_hash,user_type) VALUES ('Administrator',$1,$2,'admin') ON CONFLICT (email) DO UPDATE SET user_type='admin'",
        [email, hash]
      );
    }
  }
  const port = Number(process.env.PORT || 5000);
  server.listen(port, '0.0.0.0', () => console.log('Smart Parking listening on', port));
}
start().catch(err => { console.error('[startup]', err.message); process.exit(1); });
