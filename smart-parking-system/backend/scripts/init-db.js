require('dotenv').config();
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../db');

async function init() {
  const schema = fs.readFileSync(path.join(__dirname, '../../database/schema.sql'), 'utf8');
  await db.query(schema);
  console.log('[db] schema applied');
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) {
    const hash = await bcrypt.hash(password, 12);
    await db.query(
      "INSERT INTO users (username,email,password_hash,user_type) VALUES ('Administrator',$1,$2,'admin') " +
      "ON CONFLICT (email) DO UPDATE SET user_type='admin'",
      [email, hash]
    );
    console.log('[db] admin account ensured:', email);
  } else {
    console.log('[db] ADMIN_EMAIL/ADMIN_PASSWORD not set; no admin account seeded');
  }
}

init().then(() => db.pool.end()).catch(async err => {
  console.error('[db:init]', err.message);
  await db.pool.end();
  process.exit(1);
});