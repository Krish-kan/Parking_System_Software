const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const router = express.Router();

async function canManageLot(user, lotId) {
  if (user.user_type === 'admin') return true;
  const r = await db.query('SELECT 1 FROM parking_lots WHERE lot_id=$1 AND owner_id=$2', [lotId, user.user_id]);
  return r.rowCount > 0;
}

router.get('/', async (req, res) => {
  try {
    const city = String(req.query.city || '').trim();
    const params = city ? [city] : [];
    const filter = city ? 'WHERE l.city ILIKE $1' : '';
    const r = await db.query(
      'SELECT l.*, COUNT(s.space_id) FILTER (WHERE s.status=\\'active\\')::int AS active_spaces, ' +
      'COUNT(s.space_id) FILTER (WHERE s.status=\\'active\\' AND NOT EXISTS (' +
      'SELECT 1 FROM reservations b WHERE b.space_id=s.space_id AND b.status IN (\\'pending\\',\\'confirmed\\') ' +
      'AND b.start_time < NOW() + INTERVAL \\'365 days\\' AND b.end_time > NOW()))::int AS currently_available ' +
      'FROM parking_lots l LEFT JOIN parking_spaces s ON s.lot_id=l.lot_id ' + filter + ' GROUP BY l.lot_id ORDER BY l.lot_id',
      params
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[lots/list]', err.message);
    res.status(500).json({ error: 'Unable to load parking lots' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const r = await db.query('SELECT * FROM parking_lots WHERE lot_id=$1', [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Parking lot not found' });
    res.json(r.rows[0]);
  } catch { res.status(500).json({ error: 'Unable to load parking lot' }); }
});

router.post('/', auth(['admin','owner']), async (req, res) => {
  try {
    const { lot_name, address, city, state, latitude, longitude, total_spaces, hourly_rate } = req.body;
    if (!String(lot_name || '').trim()) return res.status(400).json({ error: 'lot_name is required' });
    const r = await db.query(
      'INSERT INTO parking_lots (lot_name,address,city,state,latitude,longitude,total_spaces,owner_id,hourly_rate) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING lot_id',
      [String(lot_name).trim(), address || null, city || null, state || null,
       latitude ?? null, longitude ?? null, Math.max(0, Number(total_spaces) || 0), req.user.user_id,
       Math.max(0, Number(hourly_rate) || 0)]
    );
    res.status(201).json({ lot_id: r.rows[0].lot_id });
  } catch (err) {
    console.error('[lots/create]', err.message);
    res.status(500).json({ error: 'Unable to create parking lot' });
  }
});

router.put('/:id', auth(['admin','owner']), async (req, res) => {
  try {
    if (!(await canManageLot(req.user, req.params.id))) return res.status(403).json({ error: 'You do not manage this lot' });
    const { lot_name, address, city, state, latitude, longitude, total_spaces, hourly_rate } = req.body;
    const r = await db.query(
      'UPDATE parking_lots SET lot_name=$1,address=$2,city=$3,state=$4,latitude=$5,longitude=$6,total_spaces=$7,hourly_rate=$8 WHERE lot_id=$9',
      [lot_name, address || null, city || null, state || null, latitude ?? null, longitude ?? null,
       Math.max(0, Number(total_spaces) || 0), Math.max(0, Number(hourly_rate) || 0), req.params.id]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Parking lot not found' });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Unable to update parking lot' }); }
});

router.get('/:lotId/spaces', async (req, res) => {
  try {
    const r = await db.query(
      'SELECT s.*, NOT EXISTS (SELECT 1 FROM reservations b WHERE b.space_id=s.space_id ' +
      'AND b.status IN (\\'pending\\',\\'confirmed\\') AND b.start_time <= NOW() AND b.end_time > NOW()) AS currently_free ' +
      'FROM parking_spaces s WHERE s.lot_id=$1 ORDER BY s.space_id', [req.params.lotId]
    );
    res.json(r.rows);
  } catch { res.status(500).json({ error: 'Unable to load parking spaces' }); }
});

router.post('/:lotId/spaces', auth(['admin','owner']), async (req, res) => {
  const client = await db.pool.connect();
  try {
    if (!(await canManageLot(req.user, req.params.lotId))) return res.status(403).json({ error: 'You do not manage this lot' });
    const spaces = req.body.spaces;
    if (!Array.isArray(spaces) || spaces.length < 1 || spaces.length > 200) {
      return res.status(400).json({ error: 'Provide between 1 and 200 spaces' });
    }
    await client.query('BEGIN');
    const inserted = [];
    for (const s of spaces) {
      const number = String(s.space_number || '').trim();
      if (!number) continue;
      const r = await client.query(
        'INSERT INTO parking_spaces (lot_id,space_number,space_type,floor_level,status,is_available) ' +
        'VALUES ($1,$2,$3,$4,$5,TRUE) ON CONFLICT (lot_id,space_number) DO NOTHING RETURNING space_id',
        [req.params.lotId, number, ['regular','handicapped','compact','ev'].includes(s.space_type) ? s.space_type : 'regular',
         s.floor_level || null, 'active']
      );
      if (r.rows[0]) inserted.push(r.rows[0].space_id);
    }
    await client.query('COMMIT');
    res.status(201).json({ success: true, inserted: inserted.length, space_ids: inserted });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[lots/spaces]', err.message);
    res.status(500).json({ error: 'Unable to add spaces' });
  } finally { client.release(); }
});

module.exports = router;