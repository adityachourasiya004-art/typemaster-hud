'use strict';

/* Create or reset an administrator account from the command line:
     node server/create-admin.js you@example.com "StrongPass1"
   If no arguments are given, the built-in defaults are used. */

const db = require('./db');
const { hashPassword } = require('./auth');

const email = (process.argv[2] || process.env.ADMIN_EMAIL || 'admin@typemaster.local').trim().toLowerCase();
const password = process.argv[3] || process.env.ADMIN_PASSWORD || 'TypeMaster#Admin2026';
const name = process.argv[4] || process.env.ADMIN_NAME || 'Administrator';

if (password.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}

const existing = db.findUserByEmail(email);

if (existing) {
  db.db.prepare("UPDATE users SET password_hash = ?, role = 'admin', status = 'active' WHERE id = ?").run(hashPassword(password), Number(existing.id));
  console.log(`Updated ${email} -> administrator, active.`);
} else {
  db.createUser({ name, email, passwordHash: hashPassword(password), role: 'admin' });
  console.log(`Created administrator ${email}.`);
}

console.log(`Password: ${password}`);
process.exit(0);
