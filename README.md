# ⌨ TypeMaster — HUD Typing Platform

A futuristic, HUD-styled typing test platform: timed runs with live WPM/CPM telemetry,
character-level error tracking, a shortcut quiz, finger trainer, XP/streak progression,
leaderboard, analytics dashboard, role-based admin console — and an offline support
chatbot with a real feedback inbox.

Static HTML/CSS/JS front end, **Node + SQLite** server out of the box, with an optional
full **Firebase** backend (Auth + Firestore + Hosting + Google sign-in) that activates
automatically when you deploy.

---

## ✨ Features

### Typing engine
- **Timed tests** (15/30/60/120 s) with live **WPM**, **CPM**, accuracy and error telemetry
- **158 practice texts** across 5 categories — `general`, `education`, `technology`,
  `programming`, `code` — each with `easy` / `medium` / `hard` difficulty
- **Shuffled deck selection**: no text repeats until the whole deck is used, and a deck
  never starts with the text you just typed
- **Custom text mode** — paste your own passage and practise with it
- Correct **formulas** (same in UI, docs and chatbot):
  - `WPM = correct characters ÷ 5 ÷ elapsed minutes` (5 characters = 1 word)
  - `Accuracy = correct characters ÷ typed characters × 100`

### Skill trainers
- **Shortcut quiz** — **48 questions** across `Windows`, `Browser`, `Office`, `Developer`
  and `mixed` categories; **options are shuffled every render** (the answer is never
  stuck in the same slot) and a deck prevents repeats between rounds
- **Finger trainer** — hand/finger placement drills

### Progression & social
- **XP** for tests and quizzes, **levels**, **daily streak** and **daily challenges**
- **Leaderboard** with anti-fabrication validation (WPM ≤ 1000, accuracy ≤ 100)
- **Dashboard** with analytics: WPM/accuracy trends, heatmaps, error breakdown
- Everything persists locally for guests and syncs to the cloud when signed in

### Accounts & admin
- Email/password **sign-up, sign-in, password reset**, plus **Google sign-in**
  (enabled once your own Firebase project is configured — see `SETUP-FIREBASE.md`)
- **Role-based admin console**: user management, test/analytics review, **feedback
  inbox**, site settings
- Guests can use the whole trainer; signing in only adds sync + leaderboard

### Support chatbot
- Offline, **rule-based assistant** on every page — answers questions about WPM,
  accuracy, tests, quiz, dashboard, XP, sign-in, theme, privacy and more
- Honest by design: it labels itself an offline bot, invents no humans, emails or
  response times
- **Real feedback pipeline**: messages are stored (Node/SQLite or Firestore) and appear
  in the admin console with status triage (`new` → `handled`) and delete
- Accessible: `role="dialog"`, focus trap, Escape/outside-click close, polite live
  region, `sessionStorage` conversation persistence, full `prefers-reduced-motion` support

### Design
- Deep black/graphite HUD with electric cyan & neon green accents, thin borders,
  grid backgrounds, subtle glow — responsive from mobile to desktop
- Light/dark theme toggle
- Smooth & subtle motion: soft fade/slide entrances, gentle hover lifts, staggered
  menu transitions — all disabled under `prefers-reduced-motion`
- CSP `script-src 'self'` — no inline handlers, Firebase SDKs vendored in `js/vendor/`

---

## 🚀 Quick start (Node + SQLite — no setup needed)

```bash
npm install
npm start
# → http://localhost:3000
```

Create your admin account:

```bash
npm run create-admin
# or: node scripts/grant-admin.js <email>
```

Default admin (first run): `admin@typemaster.local` / `TypeMaster#Admin2026`
— change it after first sign-in.

### Run the tests

```bash
npm test          # legacy API suite (60) + Firestore rules suite (55)
npm run test:legacy
npm run test:rules   # starts its own Firestore emulator on :8080
```

---

## 🔥 Firebase mode (optional)

The site auto-detects Firebase hosting (`*.web.app`, `*.firebaseapp.com`) and switches
`js/api.js` to the Firebase implementation in `js/fb.js`; otherwise it falls back to the
Node server. Force either mode with `?fb=1` / `?no-fb=1`.

```bash
# local emulators (demo project, no billing)
firebase emulators:start --only hosting,firestore,auth --project demo-typemaster

# deploy your own project
firebase login
firebase use <your-project-id>
npm run deploy            # hosting + rules + indexes
```

Full walkthrough (creating the project, Google sign-in, admin allowlist, security
headers): **[SETUP-FIREBASE.md](SETUP-FIREBASE.md)**

Firestore security rules ship in [`firestore.rules`](firestore.rules) — result documents
are immutable, only the owner (or an admin) can read them, and the `feedback` collection
only accepts writes from signed-in users.

---

## 📁 Project structure

```
├── index.html            # typing test
├── shortcuts.html        # shortcut quiz
├── tips.html             # finger trainer & tips
├── progress.html         # dashboard / analytics
├── leaderboard.html      # leaderboard
├── login.html · signup.html · forgot-password.html · reset-password.html
├── admin.html            # admin console (role: admin)
├── style.css             # HUD design system
├── script.js             # typing engine, quiz, text/question banks
├── css/                  # auth, admin, chatbot styles
├── js/
│   ├── api.js            # unified API surface (Node ↔ Firebase)
│   ├── fb.js             # Firebase implementation
│   ├── auth.js           # client-side auth flows & validation
│   ├── chatbot.js        # support widget (rule-based intents)
│   ├── admin.js · dashboard.js · leaderboard.js · charts.js
│   ├── firebase-config.js
│   └── vendor/           # Firebase compat SDKs (self-hosted for CSP)
├── server/               # Node HTTP API + SQLite (better-sqlite3)
│   ├── index.js · api.js · admin.js · auth.js · db.js
├── test/                 # legacy API tests + Firestore rules tests
├── scripts/grant-admin.js
├── firestore.rules · firestore.indexes.json · firebase.json
└── SETUP-FIREBASE.md
```

---

## 🎯 Key endpoints (Node API)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/auth/signup` | — | create account |
| POST | `/api/auth/login` | — | sign in (rate-limited) |
| POST | `/api/auth/logout` | session | sign out |
| POST | `/api/results` | session/guest | save a typing run |
| GET | `/api/leaderboard` | — | ranked board |
| POST | `/api/quiz` | session | save quiz score → XP |
| POST | `/api/feedback` | optional | file support message (5–2000 chars) |
| GET/PATCH/DELETE | `/api/feedback[/:id]` | admin | triage feedback |

The same surface is implemented for Firestore in `js/fb.js`, so the front end never
needs to know which backend is active.

---

## ⚠️ Known limitations (honest list)

- **Metrics are client-reported** — there is no server-side anti-cheat; a modified
  client can submit arbitrary numbers (validation only clamps obviously fake values).
- **Admin account deletion** removes Firestore/SQLite data but cannot delete the
  Firebase Auth user (requires the Admin SDK / a Cloud Function).
- The **hosting emulator** does not apply production security headers/CSP — those come
  from your Firebase project configuration.
- The support chatbot is **not an LLM** and does not send emails; it answers from a
  fixed topic list and stores feedback for the admin inbox.
- Google sign-in requires your own Firebase project (Spark plan is enough — no Cloud
  Functions are used).

---

## 🧪 Verification status

- `npm test` → **60/60 legacy API tests** and **55/55 Firestore rules tests** green
- Browser-verified: typing runs (guest + signed-in), quiz rounds without repeats,
  leaderboard/XP/streak, password reset, admin panels, chatbot feedback round-trip
  (widget → API → admin inbox → triage → delete), Firebase guest-mode 401 honesty
- 10-page sweep: **0 console errors, 0 horizontal overflow**

---

Built with vanilla JS — no bundler, no framework.
