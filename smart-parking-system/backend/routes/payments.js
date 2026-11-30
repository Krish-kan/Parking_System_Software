const crypto = require('crypto');
const express = require('express');
const Razorpay = require('razorpay');
const PDFDocument = require('pdfkit');
const db = require('../db');
const auth = require('../middleware/auth');
const router = express.Router();

async function ownedReservation(reservationId, user) {
  const r = await db.query(
    'SELECT * FROM reservations WHERE reservation_id=$1 AND ($2::bigint IS NULL OR user_id=$2)',
    [reservationId, user.user_type === 'admin' ? null : user.user_id]
  );
  return r.rows[0] || null;
}

router.get('/mode', (_req, res) => {
  res.json({ mode: process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? 'razorpay' : 'mock',
    key_id: process.env.RAZORPAY_KEY_ID || null });
});

router.post('/create-order', auth(['user','admin','owner']), async (req, res) => {
  try {
    const { reservation_id } = req.body;
    const reservation = await ownedReservation(reservation_id, req.user);
    if (!reservation) return res.status(404).json({ error: 'Reservation not found' });
    const alreadyPaid = await db.query("SELECT 1 FROM payments WHERE reservation_id=$1 AND payment_status='paid' LIMIT 1", [reservation_id]);
    if (alreadyPaid.rowCount) return res.status(409).json({ error: 'This reservation is already paid' });
    const amount = Math.round(Number(reservation.total_amount) * 100);
    const key_id = process.env.RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;
    if (!key_id || !key_secret) {
      const mockId = 'order_mock_' + reservation_id;
      await db.query('UPDATE reservations SET razorpay_order_id=$1 WHERE reservation_id=$2', [mockId, reservation_id]);
      return res.json({ mock: true, id: mockId, amount, currency: 'INR', receipt: 'rcpt_' + reservation_id });
    }
    const rzp = new Razorpay({ key_id, key_secret });
    const order = await rzp.orders.create({ amount, currency: 'INR', receipt: 'rcpt_' + reservation_id });
    await db.query('UPDATE reservations SET razorpay_order_id=$1 WHERE reservation_id=$2', [order.id, reservation_id]);
    res.json({ ...order, key_id });
  } catch (err) {
    console.error('[payments/create-order]', err.message);
    res.status(500).json({ error: 'Unable to create payment order' });
  }
});

router.post('/mark-paid', auth(['user','admin','owner']), async (req, res) => {
  try {
    const { reservation_id, order_id, payment_id, signature } = req.body;
    const reservation = await ownedReservation(reservation_id, req.user);
    if (!reservation) return res.status(404).json({ error: 'Reservation not found' });
    if (!reservation.razorpay_order_id || order_id !== reservation.razorpay_order_id) {
      return res.status(400).json({ error: 'Payment order does not belong to this reservation' });
    }
    const keyId = process.env.RAZORPAY_KEY_ID;
    const secret = process.env.RAZORPAY_KEY_SECRET;
    let method = 'mock';
    let transactionId = 'mock_txn_' + reservation_id;
    if (keyId && secret) {
      if (!payment_id || !signature) return res.status(400).json({ error: 'Payment signature is required' });
      const expected = crypto.createHmac('sha256', secret).update(order_id + '|' + payment_id).digest('hex');
      const a = Buffer.from(expected);
      const b = Buffer.from(String(signature));
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(400).json({ error: 'Payment signature verification failed' });
      }
      method = 'card';
      transactionId = payment_id;
    } else if (order_id !== 'order_mock_' + reservation_id) {
      return res.status(400).json({ error: 'Mock payment order mismatch' });
    }
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query("SELECT 1 FROM payments WHERE reservation_id=$1 AND payment_status='paid' LIMIT 1 FOR UPDATE", [reservation_id]);
      if (existing.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Payment already recorded' });
      }
      await client.query(
        "INSERT INTO payments (reservation_id,user_id,amount,payment_method,transaction_id,payment_status) VALUES ($1,$2,$3,$4,$5,'paid') ON CONFLICT (transaction_id) DO NOTHING",
        [reservation_id, reservation.user_id, reservation.total_amount, method, transactionId]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.json({ ok: true, mode: method, message: method === 'mock' ? 'Payment recorded (MOCK/TEST - no real payment was made).' : 'Payment signature verified.' });
  } catch (err) {
    console.error('[payments/mark-paid]', err.message);
    res.status(500).json({ error: 'Unable to record payment' });
  }
});

router.get('/receipt/:reservation_id', auth(['user','admin','owner']), async (req, res) => {
  try {
    const reservationId = req.params.reservation_id;
    const r = await db.query(
      'SELECT r.*,u.username,u.email,l.lot_name,l.address,p.payment_method,p.payment_status FROM reservations r ' +
      'JOIN users u ON u.user_id=r.user_id JOIN parking_lots l ON l.lot_id=r.lot_id ' +
      "LEFT JOIN payments p ON p.reservation_id=r.reservation_id AND p.payment_status='paid' " +
      'WHERE r.reservation_id=$1 AND ($2::bigint IS NULL OR r.user_id=$2) ORDER BY p.payment_id DESC LIMIT 1',
      [reservationId, req.user.user_type === 'admin' ? null : req.user.user_id]
    );
    const row = r.rows[0];
    if (!row) return res.status(404).json({ error: 'Receipt not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename=smart-parking-receipt-' + reservationId + '.pdf');
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    doc.pipe(res);
    doc.fontSize(20).text('Smart Parking - Receipt', { align: 'center' }).moveDown();
    doc.fontSize(11).text('Reservation: ' + row.reservation_id);
    doc.text('Customer: ' + row.username + ' (' + row.email + ')');
    doc.text('Parking lot: ' + row.lot_name);
    doc.text('Address: ' + (row.address || 'N/A'));
    doc.text('Space: ' + row.space_id);
    doc.text('Start: ' + row.start_time);
    doc.text('End: ' + row.end_time);
    doc.text('Amount: INR ' + row.total_amount);
    doc.text('Reservation status: ' + row.status);
    doc.text('Payment status: ' + (row.payment_status || 'unpaid'));
    if (row.payment_method === 'mock') doc.text('MOCK/TEST - no real payment was made.');
    if (row.qr_code && row.qr_code.startsWith('data:image/png;base64,')) {
      doc.moveDown().text('Reservation QR code:');
      doc.image(Buffer.from(row.qr_code.split(',')[1], 'base64'), { fit: [130,130] });
    }
    doc.end();
  } catch (err) {
    console.error('[payments/receipt]', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Unable to generate receipt' });
  }
});

router.get('/analytics/revenue-by-lot', auth(['admin','owner']), async (req, res) => {
  try {
    let r;
    if (req.user.user_type === 'admin') r = await db.query('SELECT * FROM vw_revenue_by_lot ORDER BY lot_id');
    else r = await db.query('SELECT v.* FROM vw_revenue_by_lot v JOIN parking_lots l ON l.lot_id=v.lot_id WHERE l.owner_id=$1 ORDER BY v.lot_id', [req.user.user_id]);
    res.json(r.rows);
  } catch { res.status(500).json({ error: 'Unable to load revenue report' }); }
});

router.get('/analytics/counters', auth(['admin','owner']), async (req, res) => {
  try {
    const ownerFilter = req.user.user_type === 'admin' ? '' : ' WHERE owner_id=$1';
    const ownerArg = req.user.user_type === 'admin' ? [] : [req.user.user_id];
    const lotCount = await db.query('SELECT COUNT(*)::int AS n FROM parking_lots' + ownerFilter, ownerArg);
    const userCount = req.user.user_type === 'admin'
      ? await db.query('SELECT COUNT(*)::int AS n FROM users')
      : await db.query('SELECT COUNT(DISTINCT r.user_id)::int AS n FROM reservations r JOIN parking_lots l ON l.lot_id=r.lot_id WHERE l.owner_id=$1', ownerArg);
    const spaceCount = req.user.user_type === 'admin'
      ? await db.query('SELECT COUNT(*)::int AS n FROM parking_spaces')
      : await db.query('SELECT COUNT(*)::int AS n FROM parking_spaces s JOIN parking_lots l ON l.lot_id=s.lot_id WHERE l.owner_id=$1', ownerArg);
    const reservationCount = req.user.user_type === 'admin'
      ? await db.query('SELECT COUNT(*)::int AS n FROM reservations')
      : await db.query('SELECT COUNT(*)::int AS n FROM reservations r JOIN parking_lots l ON l.lot_id=r.lot_id WHERE l.owner_id=$1', ownerArg);
    res.json({ users: userCount.rows[0].n, lots: lotCount.rows[0].n, spaces: spaceCount.rows[0].n, reservations: reservationCount.rows[0].n });
  } catch { res.status(500).json({ error: 'Unable to load counters' }); }
});

module.exports = router;