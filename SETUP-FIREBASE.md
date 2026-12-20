# TypeMaster on Firebase — setup walkthrough

TypeMaster runs on **two interchangeable backends** that expose the exact same API:

| Backend | When it is used | Data |
| --- | --- | --- |
| **Firebase** (Auth + Firestore + Hosting) | `js/firebase-config.js` is filled in **and** the page is served from Firebase (`*.web.app`, `*.firebaseapp.com`, or the hosting emulator on port `5000`) | Cloud Firestore |
| **Bundled Node + SQLite server** | everything else (e.g. `npm start` on port `3000`) | `data/typemaster.db` |

Nothing in the site changes between them: same pages, same HUD, same API contract.
The switch is decided per page load in `js/firebase-config.js` (`TM_FIREBASE_READY`).

* Force Firebase on any page: append `?fb=1`
* Force the Node server on any page: append `?no-fb=1`

> **No Cloud Functions are used on purpose** — Auth, Firestore and Hosting are all
> available on the **free Spark plan**. Functions would require the Blaze plan.

---

## Quick start (zero configuration, fully local)

The Firebase CLI ships with emulators for Auth, Firestore and Hosting, and the
repo is pre-wired with a reserved demo project id (`demo-typemaster`), so this
works before you own any Firebase project:

```powershell
# PowerShell: always use npm.cmd (npm.ps1 is blocked by execution policy)
npm.cmd run emulators:demo
```

Then open **http://127.0.0.1:5000** — that port is what tells the site to use
Firebase. Sign up, take a test, open the dashboard. Nothing leaves your machine.

Other useful local commands:

```powershell
npm.cmd run emulators          # same, using the project in .firebaserc
npm.cmd run open               # open the Emulator UI (Auth / Firestore data)
npm.cmd run grant-admin -- you@example.com   # make yourself admin locally
```

---

## Part A — create your own Firebase project

You only do this once. ~10 minutes.

### 1. Create the project

1. Go to <https://console.firebase.google.com> → **Add project**.
2. Name it (e.g. `typemaster`), continue. Google Analytics is optional — you can
   disable it, nothing in TypeMaster uses it.

### 2. Enable the sign-in methods

1. **Build → Authentication → Get started**.
2. **Sign-in method → Google** → enable → set a support email → **Save**.
3. **Sign-in method → Email/Password** → enable → **Save**
   (this keeps forgot/reset password and manual login working alongside Google).

### 3. Authorised domains

**Authentication → Settings → Authorized domains** already contains
`localhost`, `*.firebaseapp.com` and `*.web.app`. Only add a custom domain here
if you attach one later.

### 4. Register a web app and copy the config

1. **Project settings (⚙) → General → Your apps → Web app ( `</>` )**.
2. Nickname `TypeMaster web` → **Register app**.
3. Copy the whole `firebaseConfig` object.

### 5. Paste it into the site

Open `js/firebase-config.js` and replace the placeholder block:

```js
window.TM_FIREBASE_CONFIG = {
  apiKey: 'AIza...',
  authDomain: 'your-project.firebaseapp.com',
  projectId: 'your-project',
  storageBucket: 'your-project.appspot.com',
  messagingSenderId: '123456789012',
  appId: '1:123456789012:web:abc123',

  useEmulators: false,   // <-- important: you are talking to the real project

  emulator: { auth: 'http://127.0.0.1:9099', firestoreHost: '127.0.0.1', firestorePort: 8080 }
};
```

`useEmulators: false` is what stops a locally served page from talking to the
emulators. Leave it `true` while you develop locally.

### 6. Create the Firestore database

**Build → Firestore Database → Create database → Start in production mode →**
pick the region closest to you. Production mode is correct: `firestore.rules`
in this repo is what opens the database up (and only as far as it should).

### 7. Publish the security rules and indexes

```powershell
npm.cmd run deploy:rules
```

This uploads `firestore.rules` (ownership, role pinning, admin allowlist,
immutable results) and `firestore.indexes.json` (including the collection-group
index the admin console needs).

### 8. Make yourself administrator

Rules only let an **existing** admin change the `role` field, so the very first
admin is created by hand — once, in the console:

1. Sign in to your deployed site (or the emulator) so your profile document
   exists.
2. Firebase console → **Firestore → `users`** → open the document whose ID is
   your UID (Authentication → Users shows the UID next to your email).
3. **Edit** → add a field:
   * Field: `role` · Type: `string` · Value: `admin`
4. Save, reload the site. The **Command Console** link appears in the nav.

There is no self-promotion path: `firestore.rules` pins `role`, `status`,
`email` and `createdAt` on self-updates, and forces `role: "user"` on create.

### 9. Point the password-reset email at your site

Firebase's reset email must land on the page that consumes `oobCode`:

1. **Authentication → Templates → Password reset → Edit**.
2. Set the **Action URL** to:
   `https://YOUR-PROJECT.web.app/reset-password.html`
3. Save. (Also set the sender name/email if you want.)

`js/auth.js` accepts both `?token=` (Node server) and `?oobCode=` (Firebase).

### 10. Deploy the site

```powershell
npm.cmd run deploy:hosting     # or: npm.cmd run deploy  (hosting + rules + indexes)
```

Open `https://YOUR-PROJECT.web.app` — sign in with Google, take a test, check
the dashboard. Done.

---

## Part B — day-to-day development

```powershell
# local site + local data, no cloud involved
npm.cmd run emulators:demo     # http://127.0.0.1:5000

# classic Node + SQLite mode (unchanged from before the migration)
npm.cmd start                  # http://localhost:3000

# tests
npm.cmd run test:legacy        # 60 API contract tests against an isolated server + temp DB
npm.cmd run test:rules         # 55 Firestore security-rule tests
npm.cmd test                   # both of the above, back to back
```

> **Ports:** `test:rules` (and therefore `npm test`) starts its own Firestore
> emulator, so stop `emulators:start` first or the ports will collide.
> `test:legacy` needs nothing running — it boots its own server on port `3107`
> against a throwaway database and deletes it afterwards.

> **PowerShell:** use `npm.cmd …`. Plain `npm` is blocked by the default
> execution policy on this machine.

### Talking to your real project from a local page

Serve the files on **port 5000** (what `firebase emulators:hosting` uses), or
open any local page with `?fb=1`:

```
http://localhost:3000/index.html?fb=1
```

The emulator ports in `js/firebase-config.js` are ignored when
`useEmulators: false`.

---

## Data model

```
users/{uid}                     name, email, role(user|admin), status(active|suspended),
                                provider(password|google), photoURL, xp, quizBest,
                                createdAt, lastActivity,
                                stats { totalTests, bestWpm, averageWpm, averageAccuracy,
                                        totalPracticeSeconds, sumWpm, sumAccuracy,
                                        streak, lastTestDate, best, baselineAvg,
                                        byDifficulty { easy|medium|hard } }

users/{uid}/results/{id}        immutable record: wpm, cpm, accuracy, correct/incorrect
                                characters, backspaces, mistakes, duration, difficulty,
                                category, paragraph_id, source(live|legacy),
                                client_key, created_at, user_id

leaderboard/{uid}               public ranking row, rewritten after every test
settings/site                   registrationEnabled, leaderboardEnabled, siteNotice
```

* All dates are **ISO-8601 strings**, so the existing renderers work unchanged.
* Stats are denormalised onto `users/{uid}` and updated **incrementally**
  (1 read + 3 writes per test) to stay comfortably inside free-tier quotas.
* `client_key` makes result submission idempotent — a retry returns
  `{ duplicate: true }` instead of double-counting.

---

## Verification performed in this repo

| Area | Result |
| --- | --- |
| Firestore security rules | **55/55** pass (`test/rules.test.js`) |
| Node/SQLite API contract | **60/60** pass (`api-test.js`) |
| Sign-up → sign-out → sign-in (emulator) | verified in-browser, 0 console errors |
| Typing test → Firestore save → dashboard/leaderboard refresh | verified (106 WPM run, XP/streak updated) |
| Password reset (`?oobCode=`) → new password → old password rejected | verified end-to-end |
| Admin: suspend / activate / delete-with-email-confirm / settings toggles | verified |
| Registration closed, leaderboard disabled | verified from a signed-out session |
| Suspended account sign-in | blocked with a clear message |
| Google button with no popup permission | shows a friendly error, no crash |
| Node-server build (`localhost:3000`) | stays on SQLite, Google button hidden |

**Google sign-in itself cannot be tested without your own project** (it needs
your OAuth client id) — that is the one step to confirm after step 5.
The content security policy in `firebase.json` already allows the two Google
origins that flow needs (`accounts.google.com` in `frame-src`, `apis.google.com`
in `script-src`).

---

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Toast: *"Firebase is not configured yet…"* | `js/firebase-config.js` still has the placeholder, or the page is not on a Firebase host (use `?fb=1`). |
| Google popup error `auth/operation-not-allowed` | Google sign-in not enabled in **Authentication → Sign-in method**. |
| `auth/unauthorized-domain` | Add your domain under **Authentication → Settings → Authorized domains**. |
| `permission-denied` on save | `firestore.rules` not published → `npm.cmd run deploy:rules`. |
| Admin page says you lack privileges | Your `users/{uid}` document needs `role: "admin"` (step 8). |
| Reset email links to the wrong page | **Authentication → Templates → Password reset → Action URL** (step 9). |
| `FAILED_PRECONDITION: index required` | `npm.cmd run deploy:rules` (indexes are part of that script). |
| Port already in use | Another emulator/server holds 5000, 8080 or 9099 → stop it, or change the ports in `firebase.json` **and** `js/firebase-config.js`. |

---

## Known limitations (be honest about these)

* **Metrics are client-reported.** WPM/accuracy are calculated in the browser
  and stored as sent — the same trust model as the previous server. Real
  anti-cheat would need Cloud Functions (Blaze plan).
* **Deleting an account from the admin console removes its Firestore data**
  (profile, results, leaderboard row) but cannot delete the Firebase Auth user
  — that requires the Admin SDK, i.e. a server or Cloud Function.
* **Free-tier quotas** (50k reads / 20k writes per day) are generous for this
  app because stats are denormalised; the admin console reads all users and all
  results, which is the heaviest operation — fine at thousands of accounts,
  worth revisiting at tens of thousands.
