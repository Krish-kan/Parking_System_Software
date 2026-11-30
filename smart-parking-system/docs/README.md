# Smart Parking Management System

## Stack
- Frontend: HTML, CSS and vanilla JavaScript
- Backend: Node.js, Express and Socket.IO
- Database: PostgreSQL
- Authentication: JWT and bcrypt
- Optional payments: Razorpay (server-side signature verification)
- Receipts: PDFKit
- Reservations: QR code generation

## Development
See the repository root README for setup. The server serves the frontend and API from one origin; use relative /api/... paths. The default health endpoint is /health.

Public registration creates user accounts only. Admin access is provisioned with ADMIN_EMAIL and ADMIN_PASSWORD.
