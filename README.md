# Neuredo Portal
Real full-stack build: Node + Express + SQLite, JWT auth, bcrypt passwords, role-based API.

## Run
```
npm install
JWT_SECRET="a-long-random-string" npm start     # http://localhost:3000
```
First start creates `neuredo.db` with demo data. Password for all demo accounts: `neuredo123`
- Student: student@neuredo.com   - Teacher: teacher@neuredo.com
- Parent: parent@neuredo.com     - Admin: admin@neuredo.com

## Structure
- `server.js` – database, auth, API (`/api/login, /me, /classes, /people, /notifications, /admin-messages, /support, /stats, /children`)
- `public/index.html` – the portal UI, talking to the API
