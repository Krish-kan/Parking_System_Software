# Smart Parking System - deployment preparation

This branch prepares the existing Smart Parking System for Render using Node.js, Express, Socket.IO and PostgreSQL.

## Run locally

1. Install Node.js 20 or later and PostgreSQL.
2. Copy smart-parking-system/.env.example to smart-parking-system/.env and set DATABASE_URL and a 32+ character random JWT_SECRET.
3. From smart-parking-system/, run npm ci, npm run db:init, then npm start.
4. Open http://localhost:5000.

## Render

- Root directory: smart-parking-system
- Runtime: Node
- Build command: npm ci
- Start command: npm start
- Health check: /health
- PostgreSQL: set DATABASE_URL to the Render database internal connection string and DB_SSL=false for that private Render connection.
- Set JWT_SECRET to a strong random value and ADMIN_EMAIL / ADMIN_PASSWORD to provision an admin login. Do not commit secrets.
- AUTO_INIT_DB=true applies the idempotent schema at startup. Set false and run npm run db:init manually if preferred.

## Payments

Without both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, the UI uses a clearly labelled mock payment flow. Mock records do not represent real payments. Configure Razorpay test credentials before testing checkout; use live credentials only after production validation.

## Important hosting note

Render's free PostgreSQL instances are time-limited; check Render's current database lifecycle and pricing before using one for long-lived data. Export/back up data before expiry or use an external PostgreSQL provider with a durable free/paid plan.

## Tests

npm run check validates JavaScript syntax. npm test runs unit tests. Run full database-backed smoke tests against a disposable PostgreSQL instance before production use.
