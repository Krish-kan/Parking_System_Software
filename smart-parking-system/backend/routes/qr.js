const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const router = express.Router();

async function reservationForManager(id, user) {
  const r = await db.query(
    'SELECT r.reservation_id,r.lot_id,r.space_id,r.status FROM reservations r JOIN parking_lots l ON l.lot_id=r.lot_id ' +
    'WHERE r.reservation_id=$1 AND ($2::bigint IS NULL OR l.owner_id=$2 OR $3::boolean)',
    [id, user.user_type === 'admin' ? null : user.user_id, user.user_type === 'admin']
  );
  return r.rows[0] || null;
}

router.post('/validate-entry', auth(['admin','owner']), async (req, res) => {
  const client = await db.pool.connect();
  try {
    const r = await reservationForManager(req.body.reservation_id, req.user);
    if (!r) return res.status(404).json({ error: 'Reservation not found or not managed by you' });
    if (r.status !== 'confirmed') return res.status(400).json({ error: 'Reservation is not confirmed' });
    await client.query('BEGIN');
    const paid = await client.query("SELECT 1 FROM payments WHERE reservation_id=$1 AND payment_status='paid' LIMIT 1", [r.reservation_id]);
    if (!paid.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Payment is not recorded' });
    }
    const active = await client.query('SELECT 1 FROM parking_sessions WHERE reservation_id=$1 AND exit_time IS NULL LIMIT 1', [r.reservation_id]);
    if (active.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Entry already validated' });
    }
    await client.query('INSERT INTO parking_sessions (reservation_id,entry_time) VALUES ($1,NOW())', [r.reservation_id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Unable to validate entry' });
  } finally { client.release(); }
});

router.post('/validate-exit', auth(['admin','owner']), async (req, res) => {
  const client = await db.pool.connect();
  try {
    const reservation = await reservationForManager(req.body.reservation_id, req.user);
    if (!reservation) return res.status(404).json({ error: 'Reservation not found or not managed by you' });
    await client.query('BEGIN');
    const session = await client.query(
      'SELECT session_id,entry_time FROM parking_sessions WHERE reservation_id=$1 AND exit_time IS NULL ORDER BY session_id DESC LIMIT 1 FOR UPDATE',
      [reservation.reservation_id]
    );
    if (!session.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'No active parking session' });
    }
    await client.query(
      'UPDATE parking_sessions SET exit_time=NOW(),actual_duration=GREATEST(0,EXTRACT(EPOCH FROM (NOW()-entry_time))/60)::int WHERE session_id=$1',
      [session.rows[0].session_id]
    );
    await client.query("UPDATE reservations SET status='completed' WHERE reservation_id=$1", [reservation.reservation_id]);
    await client.query('COMMIT');
    req.app.get('io')?.emit('space_update', { lot_id: reservation.lot_id, space_id: reservation.space_id });
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Unable to validate exit' });
  } finally { client.release(); }
});

module.exports = router;