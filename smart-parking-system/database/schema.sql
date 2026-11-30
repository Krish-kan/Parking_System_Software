-- Smart Parking PostgreSQL schema. Safe to run repeatedly.
CREATE TABLE IF NOT EXISTS users (
  user_id BIGSERIAL PRIMARY KEY,
  username VARCHAR(80) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  phone VARCHAR(30),
  user_type VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (user_type IN ('admin','owner','user')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS parking_lots (
  lot_id BIGSERIAL PRIMARY KEY, lot_name VARCHAR(120) NOT NULL, address VARCHAR(240), city VARCHAR(80), state VARCHAR(80),
  latitude NUMERIC(10,8), longitude NUMERIC(11,8), total_spaces INTEGER NOT NULL DEFAULT 0,
  owner_id BIGINT REFERENCES users(user_id), hourly_rate NUMERIC(9,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS parking_spaces (
  space_id BIGSERIAL PRIMARY KEY, lot_id BIGINT NOT NULL REFERENCES parking_lots(lot_id) ON DELETE CASCADE,
  space_number VARCHAR(30) NOT NULL,
  space_type VARCHAR(20) NOT NULL DEFAULT 'regular' CHECK (space_type IN ('regular','handicapped','compact','ev')),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','maintenance')),
  floor_level VARCHAR(30), is_available BOOLEAN NOT NULL DEFAULT TRUE, UNIQUE(lot_id, space_number)
);

CREATE TABLE IF NOT EXISTS reservations (
  reservation_id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(user_id),
  space_id BIGINT NOT NULL REFERENCES parking_spaces(space_id), lot_id BIGINT NOT NULL REFERENCES parking_lots(lot_id),
  start_time TIMESTAMPTZ NOT NULL, end_time TIMESTAMPTZ NOT NULL, total_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','cancelled','completed')),
  qr_code TEXT, razorpay_order_id VARCHAR(120), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_time > start_time)
);
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(120);
CREATE INDEX IF NOT EXISTS reservations_space_time_idx ON reservations(space_id, start_time, end_time);

CREATE TABLE IF NOT EXISTS payments (
  payment_id BIGSERIAL PRIMARY KEY, reservation_id BIGINT NOT NULL REFERENCES reservations(reservation_id),
  user_id BIGINT NOT NULL REFERENCES users(user_id), amount NUMERIC(10,2) NOT NULL,
  payment_method VARCHAR(20) NOT NULL DEFAULT 'card' CHECK (payment_method IN ('card','upi','wallet','cash','mock')),
  transaction_id VARCHAR(160) UNIQUE,
  payment_status VARCHAR(20) NOT NULL DEFAULT 'created' CHECK (payment_status IN ('created','paid','failed','refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS parking_sessions (
  session_id BIGSERIAL PRIMARY KEY, reservation_id BIGINT NOT NULL REFERENCES reservations(reservation_id),
  entry_time TIMESTAMPTZ, exit_time TIMESTAMPTZ, actual_duration INTEGER, additional_charges NUMERIC(10,2) NOT NULL DEFAULT 0
);

CREATE OR REPLACE VIEW vw_available_spaces AS
SELECT s.space_id, s.lot_id, s.space_number, s.is_available, s.status
FROM parking_spaces s WHERE s.is_available = TRUE AND s.status = 'active';

CREATE OR REPLACE VIEW vw_revenue_by_lot AS
SELECT r.lot_id, COALESCE(SUM(p.amount), 0) AS revenue, COUNT(p.payment_id) AS payments_count
FROM payments p JOIN reservations r ON r.reservation_id = p.reservation_id
WHERE p.payment_status = 'paid' GROUP BY r.lot_id;

INSERT INTO parking_lots (lot_name,address,city,state,total_spaces,hourly_rate)
SELECT 'Central Plaza Parking','123 Main St','Patiala','Punjab',10,40.00
WHERE NOT EXISTS (SELECT 1 FROM parking_lots WHERE lot_name='Central Plaza Parking');

INSERT INTO parking_spaces (lot_id,space_number,space_type,status,is_available)
SELECT l.lot_id, 'A' || n, 'regular', 'active', TRUE
FROM parking_lots l CROSS JOIN generate_series(1,10) AS n
WHERE l.lot_name='Central Plaza Parking'
ON CONFLICT (lot_id,space_number) DO NOTHING;
