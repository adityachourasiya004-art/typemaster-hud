'use strict';

/* =========================================================
   GRANT ADMIN (local emulator helper)
   ---------------------------------------------------------
   Firestore rules only let an EXISTING administrator change
   the `role` field, which means the very first administrator
   has to be created out-of-band. On a live project that is a
   one-time edit in the Firebase console (see SETUP-FIREBASE.md,
   step 7). This script does the same thing automatically for
   the LOCAL emulator, where the console is unnecessary.

     node scripts/grant-admin.js you@example.com
     node scripts/grant-admin.js <firebase-uid>

   It talks straight to the Firestore emulator's REST API, so it
   needs no service account and no extra npm packages. If the
   emulator is not running it prints the manual console steps
   instead of failing.
========================================================= */

const fs = require('fs');
const path = require('path');

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const PROJECT = readProjectId();
const BASE = `http://${EMULATOR}/v1/projects/${PROJECT}/databases/(default)/documents`;

function readProjectId() {
  if (process.env.GCLOUD_PROJECT) return process.env.GCLOUD_PROJECT;
  try {
    const rc = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '.firebaserc'), 'utf8')
    );
    return (rc.projects && rc.projects.default) || 'demo-typemaster';
  } catch (_) {
    return 'demo-typemaster';
  }
}

function fieldValue(value) {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (value === null || value === undefined) return { nullValue: null };
  return { stringValue: String(value) };
}

async function rest(method, url, body) {
  const response = await fetch(url, {
    method,
    /* The Firestore emulator recognises the literal token "owner"
       as the Admin SDK identity and bypasses security rules with
       it - exactly what a console edit does on a live project.
       This header is only ever sent to the local emulator. */
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    json = null;
  }
  if (!response.ok) {
    const message =
      (json && json.error && json.error.message) || text || response.statusText;
    const error = new Error(`${response.status} ${message}`);
    error.status = response.status;
    throw error;
  }
  return json;
}

async function findByEmail(email) {
  const url = `${BASE}:runQuery`;
  const body = {
    structuredQuery: {
      from: [{ collectionId: 'users' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'email' },
          op: 'EQUAL',
          value: { stringValue: email.toLowerCase() }
        }
      },
      limit: 1
    }
  };

  const rows = await rest('POST', url, body);
  const hit = (rows || []).find((row) => row.document);
  return hit ? { uid: hit.document.name.split('/').pop(), doc: hit.document } : null;
}

async function main() {
  const target = (process.argv[2] || '').trim();
  if (!target) {
    console.error('Usage: node scripts/grant-admin.js <email-or-uid>');
    process.exitCode = 1;
    return;
  }

  let reachable = false;
  try {
    await rest('GET', `${BASE}/settings/site`);
    reachable = true;
  } catch (error) {
    /* 404 = emulator answered, the document simply does not
       exist yet - still counts as reachable. */
    reachable = error.status === 404 || error.status < 500;
  }

  if (!reachable) {
    console.log(`No Firestore emulator answering on ${EMULATOR}.\n`);
    console.log('Start it first:');
    console.log('  npm run emulators');
    console.log('');
    console.log('For a LIVE project, promote yourself once in the console instead:');
    console.log('  1. Firebase console > Authentication > Users > copy your UID');
    console.log('  2. Firestore > users > open the document with that ID');
    console.log('  3. Edit the "role" field to:  admin');
    console.log('  4. Save, then reload admin.html');
    process.exitCode = 1;
    return;
  }

  let uid = null;
  let email = null;

  if (target.includes('@')) {
    email = target.toLowerCase();
    const found = await findByEmail(email);
    if (!found) {
      console.error(`No user document found for ${email}.`);
      console.error('Sign in once so TypeMaster creates your profile, then re-run this.');
      process.exitCode = 1;
      return;
    }
    uid = found.uid;
  } else {
    uid = target;
    try {
      const doc = await rest('GET', `${BASE}/users/${uid}`);
      email = (doc.fields && doc.fields.email && doc.fields.email.stringValue) || null;
    } catch (error) {
      if (error.status === 404) {
        console.error(`No user document found for uid ${uid}.`);
        console.error('Sign in once so TypeMaster creates your profile, then re-run this.');
        process.exitCode = 1;
        return;
      }
      throw error;
    }
  }

  await rest(
    'PATCH',
    `${BASE}/users/${uid}?updateMask.fieldPaths=role`,
    { fields: { role: fieldValue('admin') } }
  );

  console.log('Administrator access granted.');
  console.log(`  uid:   ${uid}`);
  console.log(`  email: ${email || '(unknown)'}`);
  console.log(`  role:  admin`);
  console.log('');
  console.log('Reload http://localhost:5000/admin.html to see the admin link in the nav.');
}

main().catch((error) => {
  console.error('Failed:', error.message);
  process.exitCode = 1;
});
