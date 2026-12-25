'use strict';
// Promote a user to admin: node scripts/make-admin.js you@example.com
const db = require('../src/db');
const email = (process.argv[2] || '').trim().toLowerCase();
if (!email) { console.error('usage: node scripts/make-admin.js <email>'); process.exit(1); }
const r = db.prepare(`UPDATE users SET role='admin' WHERE email=?`).run(email);
console.log(r.changes ? `✓ ${email} is now admin` : `no user found: ${email}`);
