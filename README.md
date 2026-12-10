# Neuredo Portal
Node + Express + SQLite, JWT auth, role-based API.

## Run
```
npm install
JWT_SECRET="a-long-random-string" SUPPORT_EMAIL="support@yourdomain.com" npm start   # http://localhost:3000
```
First start creates `neuredo.db` with demo data (password for every demo account: `neuredo123`):
student@neuredo.com, teacher@neuredo.com, parent@neuredo.com, admin@neuredo.com. Remove demo accounts before launch.

## Files
- `server.js` – database, auth, base API
- `extra.js` – directory, tickets, password change, invites
- `features.js` – messaging, scheduling + availability/conflict checks, rescheduling, profile fields
- `academics.js` – assignments (create, submit, grade), attendance, progress reports
- `public/index.html`, `public/app2.js`, `public/app3.js` (dashboard, assignments, attendance, progress), `public/app2.css` – the interface
