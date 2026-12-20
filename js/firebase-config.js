'use strict';

/* =========================================================
   FIREBASE PROJECT CONFIGURATION
   ---------------------------------------------------------
   1. Create a project at https://console.firebase.google.com
   2. Build > Authentication > Sign-in method > enable Google
   3. Build > Authentication > Settings > Authorised domains:
      leave the defaults (they already include localhost and
      *.firebaseapp.com / *.web.app)
   4. Project settings > General > Your apps > Web app (</>)
      then copy the whole firebaseConfig object below.
   5. Build > Firestore Database > Create database (production
      mode, then let firestore.rules open it up - see
      SETUP-FIREBASE.md)

   Until `apiKey` is filled in, the site keeps using the
   bundled Node + SQLite backend (server/), so nothing breaks
   while you follow these steps.
========================================================= */

window.TM_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDEMO-LOCAL-EMULATOR-KEY-0000000000000',
  authDomain: 'demo-typemaster.firebaseapp.com',
  projectId: 'demo-typemaster',
  storageBucket: 'demo-typemaster.appspot.com',
  messagingSenderId: '123456789012',
  appId: '1:123456789012:web:demodemo123456',

  /* Local development talks to the Firebase emulators instead of
     Google's servers. Set to false only if you deliberately want
     a locally-served page to hit your live project. */
  useEmulators: true,

  /* Emulator ports - must match firebase.json */
  emulator: {
    auth: 'http://127.0.0.1:9099',
    firestoreHost: '127.0.0.1',
    firestorePort: 8080
  }
};

/* =========================================================
   WHEN IS FIREBASE ACTIVE?
   ---------------------------------------------------------
   Two conditions must BOTH hold:
     1. a configuration has been pasted above, and
     2. this page is being served somewhere Firebase can work.

   Condition 2 keeps the two backends from fighting: a page
   served by the bundled Node server (npm start, port 3000)
   keeps using that server, while the same files served by
   `firebase emulators:hosting` (port 5000) or deployed to
   *.web.app / *.firebaseapp.com switch to Firebase.

   Overrides for unusual setups:
     ?fb=1     force Firebase on this page load
     ?no-fb=1  force the Node server on this page load
========================================================= */

window.TM_FIREBASE_READY = (function () {
  const config = window.TM_FIREBASE_CONFIG;
  const configured = Boolean(
    config &&
    typeof config.apiKey === 'string' &&
    config.apiKey.trim().length > 10 &&
    config.projectId
  );
  if (!configured) return false;

  let force = null;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('fb') === '1') force = true;
    if (params.get('no-fb') === '1') force = false;
  } catch (_) {
    /* no location.search: fall through to host detection */
  }
  if (force !== null) return force;

  const host = window.location.hostname;
  const port = window.location.port;

  /* Firebase Hosting production domains. */
  if (/\.web\.app$/.test(host) || /\.firebaseapp\.com$/.test(host)) return true;

  /* `firebase emulators:hosting` serves on port 5000 (firebase.json). */
  if (port === '5000') return true;

  /* Anything else - the Node server, python -m http.server,
     VS Code Live Server - is not a Firebase surface. */
  return false;
})();
