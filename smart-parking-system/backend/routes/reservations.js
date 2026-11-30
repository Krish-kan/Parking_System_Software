const express = require('express');
const QRCode = require('qrcode');
const db = require('../db');
const auth = require('../middleware/auth');
const router = express.Router();

function validDate(value) {
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

router.post('/', auth(['user','admin','owner']), async (req, res) => {
  const { lot_id, space_id } = req.body;
  const start = validDate(req.body.start_time);
  const end = validDate(req.body.end_time);
  if (!Number.isInteger(Number(lot_id)) || !Number.isInteger(Number(space_id)) || !start || !end ||
      end <= start || start < new Date(Date.now() - 60_000) ||
      end - start > 24 * 60 * 60 * 1000) {
    return res.status(400).json({ error: 'Provide a valid lot, space and time window (with timezone); maximum booking is 24 hours.' });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const space = await client.query(
      'SELECT s.space_id,s.lot_id,s.status,l.hourly_rate FROM parking_spaces s JOIN parking_lots l ON l.lot_id=s.lot_id WHERE s.space_id=$1 AND s.lot_id=$2 FOR UPDATE OF s',
      [space_id, lot_id]
    );
    if (!space.rows[0] || space.rows[0].status !== 'active') {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Active parking space not found' });
    }
    const overlap = await client.query(
      "SELECT 1 FROM reservations WHERE space_id=$1 AND status IN ('pending','confirmed') AND start_time < $3 AND end_time > $2 LIMIT 1",
      [space_id, start.toISOString(), end.toISOString()]
    );
    if (overlap.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Space is already booked for that time' });
    }
    const hours = Math.max(1, Math.ceil((end - start) / 3600000));
    const amount = hours * Number(space.rows[0].hourly_rate || 0);
    const inserted = await client.query(
      "INSERT INTO reservations (user_id,space_id,lot_id,start_time,end_time,total_amount,status) VALUES ($1,$2,$3,$4,$5,$6,'confirmed') RETURNING reservation_id",
      [req.user.user_id, space_id, lot_id, start.toISOString(), end.toISOString(), amount]
    );
    const reservationId = inserted.rows[0].reservation_id;
    const qr = await QRCode.toDataURL(JSON.stringify({
      reservation_id: reservationId, user_id: req.user.user_id, space_id, ts: Date.now()
    }));
    await client.query('UPDATE reservations SET qr_code=$1 WHERE reservation_id=$2', [qr, reservationId]);
    await client.query('COMMIT');
    req.app.get('io')?.emit('space_update', { lot_id: Number(lot_id), space_id: Number(space_id) });
    res.status(201).json({ reservation_id: reservationId, amount, qr });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[reservations/create]', err.message);
    res.status(500).json({ error: 'Unable to create reservation' });
  } finally {
    client.release();
  }
});

router.get('/', auth(['user','admin','owner']), async (req, res) => {
  try {
    const r = await db.query(
      'SELECT r.*,l.lot_name,l.address FROM reservations r JOIN parking_lots l ON l.lot_id=r.lot_id WHERE r.user_id=$1 ORDER BY r.created_at DESC',
      [req.user.user_id]
    );
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Unable to load reservations' });
  }
});

module.exports = router;