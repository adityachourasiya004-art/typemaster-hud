'use strict';

/* =========================================================
   TYPEMASTER - SUPPORT CHATBOT WIDGET
   ---------------------------------------------------------
   Self-contained: builds its own DOM at runtime, registers
   every listener through addEventListener (CSP is
   script-src 'self', so no inline handlers are allowed).

   Requires js/api.js (window.TM) to be loaded first - every
   page includes api.js before this file.

   Feedback is filed through the existing client surface:
     TM.api.feedback.create(category, message)
   which hits POST /api/feedback on the Node server and the
   Firebase implementation of the same contract otherwise.

   The widget is an OFFLINE ASSISTANT: it answers from the
   site's own documentation and never claims a human, an
   email address or a response time.
========================================================= */

(function () {
  if (window.__tmChatbotMounted) return;
  window.__tmChatbotMounted = true;

  /* ---------------------------------------------------------
     CONSTANTS
  --------------------------------------------------------- */

  const STORE_KEY = 'tm_chatbot_v1';
  const MAX_STORE_CHARS = 60000; /* corrupt / oversized guard */
  const MAX_MESSAGES = 40;
  const FEEDBACK_MIN = 5;
  const FEEDBACK_MAX = 2000;
  const MATCH_THRESHOLD = 3;

  const CATEGORIES = [
    { id: 'bug', label: 'Bug' },
    { id: 'idea', label: 'Idea' },
    { id: 'compliment', label: 'Compliment' },
    { id: 'other', label: 'Other' }
  ];

  const FALLBACK_TOPICS = [
    'how the typing test works',
    'the WPM and accuracy formulas',
    'starting a test, new text and custom text',
    'the dashboard and analytics',
    'the leaderboard',
    'XP, streaks and typing levels',
    'the shortcut quiz',
    'the finger trainer',
    'sign-up, sign-in and password reset',
    'Google sign-in',
    'the theme toggle',
    'guest mode and where data is stored',
    'privacy and data deletion',
    'reporting a bug',
    'sending feedback',
    'contacting support'
  ];

  const prefersReducedMotion = () =>
    Boolean(window.matchMedia) &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const esc = (value) => {
    if (window.TM && typeof window.TM.escapeHTML === 'function') {
      return window.TM.escapeHTML(value);
    }
    return String(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  };

  /* ---------------------------------------------------------
     TOPICS
     Each topic scores against the tokenised question:
       - phrases: multi-word expressions, high weight
       - keywords: single words / short phrases, lower weight
       - +2 bonus when two or more keywords of the same topic
         appear together (co-occurrence)
     The best score >= MATCH_THRESHOLD wins; ties fall back to
     declaration order (most specific topic first).
  --------------------------------------------------------- */

  const TOPICS = [
    {
      id: 'formula-both',
      chip: 'Both formulas',
      phrases: {
        'the formulas': 7,
        'both formulas': 7,
        'formulas': 6,
        'wpm and accuracy': 7,
        'accuracy and wpm': 7,
        'how are scores calculated': 7,
        'how are the scores calculated': 7,
        'how is everything calculated': 7,
        'how do you work out the scores': 7
      },
      keywords: {},
      chips: ['formula-wpm', 'formula-accuracy', 'test-basics', 'feedback'],
      answer:
        'Two formulas drive every number on the live tiles and in the results modal.\n\n' +
        'WPM = correct characters ÷ 5 ÷ elapsed minutes, rounded. Five characters count as one word, ' +
        'so 300 correct characters in 60 seconds is 100 WPM. CPM is the same count without the ÷ 5.\n\n' +
        'Accuracy = correct characters ÷ typed characters × 100, rounded to a whole percent. ' +
        'Characters typed past the end of the passage count as typed and as errors, and nothing typed yet shows 100%.\n\n' +
        'Only correctly typed characters add speed, and the speed tiles stay at 0 until a full second has elapsed.'
    },
    {
      id: 'formula-wpm',
      chip: 'WPM formula',
      mergeWith: [{ id: 'formula-accuracy', min: 4 }],
      phrases: {
        'wpm formula': 7,
        'how is wpm calculated': 7,
        'how do you calculate wpm': 7,
        'how to calculate wpm': 7,
        'how do you count wpm': 7,
        'how does wpm work': 6,
        'calculate my wpm': 6,
        'calculate wpm': 6,
        'what is wpm': 5,
        'what does wpm mean': 6,
        'why is my wpm': 5,
        'words per minute': 5,
        'speed formula': 6,
        'how is speed calculated': 6
      },
      keywords: {
        wpm: 3, cpm: 2, formula: 2, calculate: 1, calculated: 1,
        compute: 1, computed: 1, counting: 1, speed: 1
      },
      chips: ['formula-accuracy', 'test-basics', 'dashboard', 'feedback'],
      answer:
        'WPM = correct characters ÷ 5 ÷ elapsed minutes, rounded to a whole number.\n\n' +
        'Five characters count as one word, so 300 correct characters typed in 60 seconds gives 100 WPM. ' +
        'CPM is the same count without the ÷ 5 (correct characters ÷ elapsed minutes). ' +
        'The tile reports 0 until a full second has passed, because dividing by a near-zero time would spike, ' +
        'and only characters you typed correctly count - mistakes never add speed.'
    },
    {
      id: 'formula-accuracy',
      chip: 'Accuracy formula',
      mergeWith: [{ id: 'formula-wpm', min: 4 }],
      phrases: {
        'accuracy formula': 7,
        'how is accuracy calculated': 7,
        'how do you calculate accuracy': 7,
        'how to calculate accuracy': 7,
        'how is accuracy measured': 7,
        'how do you work out accuracy': 7,
        'calculate accuracy': 6,
        'what is accuracy': 5,
        'what does accuracy mean': 6,
        'how does accuracy work': 6,
        'error percentage': 6
      },
      keywords: {
        accuracy: 3, accurate: 1, percentage: 1, mistakes: 1, typo: 1, typos: 1
      },
      chips: ['formula-wpm', 'test-basics', 'dashboard', 'feedback'],
      answer:
        'Accuracy = correct characters ÷ typed characters × 100, rounded to a whole percent.\n\n' +
        'Characters typed past the end of the passage count as typed characters (and as errors), ' +
        'and with nothing typed yet the tile shows 100%. Backspacing takes characters out of the live count, ' +
        'but everything you already finished in a completed paragraph stays counted. ' +
        'The tile turns green at 98% or higher, which is also the accuracy used by the result modal.'
    },
    {
      id: 'feedback',
      chip: 'Send feedback',
      action: 'feedback',
      phrases: {
        'send feedback': 7,
        'leave feedback': 7,
        'give feedback': 7,
        'submit feedback': 7,
        'send my feedback': 7,
        'share feedback': 7,
        'feature request': 7,
        'suggest a feature': 7,
        'suggest an improvement': 7
      },
      keywords: { feedback: 5, suggestion: 3, suggest: 2, idea: 1, improvement: 1 },
      chips: ['bug', 'support', 'privacy'],
      answer: ''
    },
    {
      id: 'bug',
      chip: 'Report a bug',
      phrases: {
        'report a bug': 7,
        'report bug': 7,
        'bug report': 7,
        'found a bug': 7,
        'theres a bug': 7,
        'report a problem': 7,
        'report an issue': 7,
        'report problems': 7,
        'something is broken': 7,
        'site is broken': 7,
        'page is broken': 7,
        'it is broken': 6,
        'doesnt work': 6,
        'not working': 6
      },
      keywords: { bug: 5, broken: 3, glitch: 3, issue: 2, doesnt: 1 },
      chips: ['feedback', 'support', 'test-basics'],
      answer:
        'Use the "Send feedback" chip in this panel and choose the Bug category.\n\n' +
        'Say what you did, what you expected and what happened, and which page you were on - ' +
        'messages must be between 5 and 2000 characters. The message is stored for administrators ' +
        '(admin console → Feedback) with your account details when you are signed in.\n\n' +
        'This widget is an offline assistant: there is no human on chat here, so the feedback inbox is the ' +
        'only channel, and no reply time can be promised.'
    },
    {
      id: 'support',
      chip: 'Contact support',
      phrases: {
        'contact support': 7,
        'support team': 7,
        'support email': 7,
        'customer service': 7,
        'talk to a human': 7,
        'talk to someone': 7,
        'speak to someone': 7,
        'real person': 7,
        'how do i contact': 7,
        'email address': 6,
        'email you': 6,
        'reach you': 6,
        'live chat': 6
      },
      keywords: { support: 4, contact: 3, email: 2, human: 2, phone: 1, respond: 1, reply: 1 },
      chips: ['bug', 'feedback', 'privacy'],
      answer:
        'This widget is the support channel: every message sent through "Send feedback" lands in the admin ' +
        'console under Feedback, together with your name and email when you are signed in (or as a guest ' +
        'record when you are not).\n\n' +
        'There is no published email address, no phone number and no live human in this widget - it is an ' +
        'offline assistant that answers from the site\'s own documentation. Pick the Bug category for problems, ' +
        'Idea for suggestions, Compliment or Other for everything else.'
    },
    {
      id: 'google',
      chip: 'Google sign-in',
      phrases: {
        'google sign': 7,
        'sign in with google': 7,
        'continue with google': 7,
        'google login': 7,
        'google account': 6,
        'use google': 6,
        'google auth': 7
      },
      keywords: { google: 6 },
      chips: ['signin', 'signup', 'password-reset', 'feedback'],
      answer:
        'Google sign-in only exists once a Firebase project is configured.\n\n' +
        'The "Continue with Google" button ships hidden on login.html and signup.html and is revealed only ' +
        'when TM.firebaseReady() is true, so the local Node-server build never shows a dead control. ' +
        'Calling the sign-in API without a project answers honestly: "Google sign-in needs a Firebase project. ' +
        'Finish the steps in SETUP-FIREBASE.md first."'
    },
    {
      id: 'theme',
      chip: 'Theme toggle',
      phrases: {
        'dark mode': 7,
        'light mode': 7,
        'change the theme': 7,
        'switch theme': 7,
        'toggle theme': 7,
        'change theme': 7,
        'too bright': 6,
        'too dark': 6
      },
      keywords: { theme: 6, dark: 2, light: 2, appearance: 2 },
      chips: ['test-basics', 'feedback'],
      answer:
        'The 🌙 button in the top bar switches between dark HUD mode and light mode. ' +
        'The choice is stored in this browser under tm_theme and is applied by the shared page script on every ' +
        'page, so the site remembers it between visits. The button doubles as the toggle: it shows 🌙 in light ' +
        'mode and ☀️ in dark mode.'
    },
    {
      id: 'password-reset',
      chip: 'Reset password',
      phrases: {
        'reset password': 7,
        'forgot password': 7,
        'password reset': 7,
        'lost my password': 7,
        'change my password': 7,
        'change password': 7,
        'new password': 6,
        'remember my password': 7,
        'password requirements': 6,
        'password rules': 6,
        'password policy': 6,
        'set a password': 6
      },
      keywords: { forgot: 4, reset: 2, password: 2 },
      chips: ['signin', 'signup', 'google', 'feedback'],
      answer:
        'Open forgot-password.html and submit your email address. The answer is always the same - "If an account ' +
        'exists for that email, a password reset link has been generated." - so accounts cannot be discovered ' +
        'from the outside, and the form is rate-limited to 5 requests per 15 minutes.\n\n' +
        'How the link reaches you depends on the backend: the bundled Node server has no mail service, so it ' +
        'prints the reset-password.html?token=... link to the server console; with Firebase configured, ' +
        'Firebase Auth sends the email instead. Open the link and choose a new password - it must be at least ' +
        '8 characters with at least one letter and one number, the same rule as sign-up.'
    },
    {
      id: 'signup',
      chip: 'Create account',
      phrases: {
        'create account': 7,
        'create an account': 7,
        'sign up': 7,
        'signup': 6,
        'register': 6,
        'new account': 6,
        'how do i join': 6,
        'make an account': 7
      },
      keywords: { signup: 5, register: 3, account: 1, password: 1, email: 1 },
      chips: ['signin', 'password-reset', 'google', 'feedback'],
      answer:
        'signup.html creates an account with a display name (2-60 characters), an email address and a password ' +
        'of at least 8 characters containing at least one letter and one number. A duplicate email answers ' +
        '"An account with that email already exists."\n\n' +
        'Once you are signed in, finished runs are posted to your account instead of this browser, your XP and ' +
        'streak travel with you, and you appear on the leaderboard automatically. An administrator can switch ' +
        'registration off platform-wide, in which case sign-up answers "Registration is currently disabled by ' +
        'the administrator."'
    },
    {
      id: 'signin',
      chip: 'Sign in',
      phrases: {
        'sign in': 7,
        'signin': 6,
        'log in': 7,
        'login': 6,
        'incorrect email': 6,
        'wrong password': 6,
        'cant log in': 7,
        'cannot log in': 7,
        'i cant sign in': 7
      },
      keywords: { login: 5, signin: 4, signed: 1, account: 1, password: 1, email: 1 },
      chips: ['signup', 'password-reset', 'google', 'feedback'],
      answer:
        'login.html signs you in with your email address and password. Wrong details answer "Incorrect email or ' +
        'password." (deliberately identical for unknown addresses), a suspended account answers "This account ' +
        'has been suspended.", and sign-in is rate-limited to 12 attempts per 15 minutes.\n\n' +
        'The ?next= parameter returns you to the page you came from after a successful sign-in, and the ' +
        'Google button appears only when a Firebase project has been configured.'
    },
    {
      id: 'xp-streak',
      chip: 'XP & streaks',
      phrases: {
        'earn xp': 7,
        'how do i get xp': 7,
        'how does xp work': 7,
        'xp formula': 7,
        'what is xp': 6,
        'practice streak': 7,
        'how does the streak': 7,
        'keep my streak': 7,
        'daily challenge': 6,
        'typing level': 6,
        'what level am': 6,
        'how are levels': 7,
        'xp bonus': 6,
        'how do levels work': 7
      },
      keywords: { xp: 4, streak: 4, challenge: 3, level: 2, levels: 2 },
      chips: ['leaderboard', 'quiz-shortcuts', 'dashboard', 'feedback'],
      answer:
        'XP: every finished run pays 20 XP + half your WPM (rounded), plus a 20 XP bonus when accuracy reaches ' +
        '95%. The shortcut quiz pays 10 XP per correct answer, and the daily challenge card on the home page ' +
        'advertises +75 XP for completing a specific duration/difficulty run at 95% accuracy today.\n\n' +
        'Streak: consecutive days with at least one run. A run today or yesterday continues the streak, ' +
        'otherwise it restarts at 1 - both the server and guest mode count it that way.\n\n' +
        'Levels come from your WPM: below 30 Beginner, 30+ Intermediate, 50+ Advanced, 70+ Typing Master.'
    },
    {
      id: 'leaderboard',
      chip: 'Leaderboard',
      phrases: {
        'leader board': 7,
        'global ranking': 7,
        'how do i rank': 7,
        'top players': 6,
        'see how i compare': 7,
        'compare with others': 7
      },
      keywords: { leaderboard: 6, ranking: 3, ranked: 2, podium: 3 },
      chips: ['xp-streak', 'dashboard', 'signup', 'feedback'],
      answer:
        'leaderboard.html ranks signed-in accounts in four modes - best WPM, average WPM, average accuracy and ' +
        'total tests - fetched with GET /api/leaderboard?mode=... (up to 50 entries, podium for the top three).\n\n' +
        'Only active accounts with at least one stored test are listed, and each row shows the operator\'s XP. ' +
        'Guests can browse the board but never appear on it: sign in and your results are included ' +
        'automatically. If an administrator has switched the leaderboard off, the page stays closed for everyone.'
    },
    {
      id: 'quiz-shortcuts',
      chip: 'Shortcut quiz',
      phrases: {
        'shortcut quiz': 7,
        'the quiz': 6,
        'quiz page': 6,
        'keyboard shortcuts': 6,
        'shortcut keys': 6,
        'key shortcuts': 6,
        'hotkeys': 6,
        'hot keys': 6,
        'alt r': 6,
        'alt n': 6,
        'alt f': 6
      },
      keywords: { quiz: 5, shortcut: 4, hotkey: 3, keybind: 3 },
      chips: ['test-basics', 'trainer', 'xp-streak', 'feedback'],
      answer:
        'shortcuts.html is the Shortcut Quiz: choose Windows, Browser, Office, Developer or Mixed, then answer ' +
        '10 questions drawn from a deck that is reshuffled only when the pool runs out, with the four options ' +
        'shuffled every time. You earn 10 XP per correct answer and signed-in scores are saved through ' +
        'POST /api/quiz.\n\n' +
        'Inside an actual typing test the site\'s own shortcuts are Alt+R (restart), Alt+N (new text) and ' +
        'Alt+F (focus mode).'
    },
    {
      id: 'trainer',
      chip: 'Finger trainer',
      phrases: {
        'finger trainer': 7,
        'typing trainer': 7,
        'home row': 7,
        'top row': 6,
        'bottom row': 6,
        'which finger': 7,
        'correct finger': 7,
        'finger practice': 7,
        'practice the keys': 6,
        'typing lesson': 6
      },
      keywords: { trainer: 5, finger: 4, fingers: 4, lesson: 2 },
      chips: ['test-basics', 'quiz-shortcuts', 'feedback'],
      answer:
        'tips.html holds the Finger Trainer with four lessons: Home Row (A S D F J K L ;), Top Row ' +
        '(Q W E R T Y U I O P), Bottom Row (Z X C V B N M) and Speed Challenge.\n\n' +
        'Press Start Test and a 10-key sequence is generated. Each key is shown with the finger that should ' +
        'press it, correct presses advance the progress bar, and a wrong key is reported with the finger to ' +
        'use instead. The lesson summary counts your correct presses and mistakes.'
    },
    {
      id: 'dashboard',
      chip: 'Dashboard',
      phrases: {
        'my dashboard': 7,
        'the dashboard': 6,
        'progress page': 7,
        'view my progress': 7,
        'my history': 6,
        'where are my results': 7,
        'my stats': 6,
        'account settings': 6,
        'my profile': 6
      },
      keywords: {
        dashboard: 6, analytics: 4, history: 3, progress: 3, insights: 3,
        achievements: 3, charts: 2, graphs: 2, stats: 2, profile: 1
      },
      chips: ['leaderboard', 'xp-streak', 'guest', 'privacy', 'feedback'],
      answer:
        'progress.html has four tabs:\n' +
        '- Overview: best/average tiles, charts, an Insights block and achievements.\n' +
        '- History: a paginated table of every run with a difficulty filter - open a row for the full record.\n' +
        '- Analytics: trends for your chosen range.\n' +
        '- Profile: display name, change password, sign out and "Clear Local Device Data".\n\n' +
        'Signed-in accounts read everything from the server; guests read the records held in this browser. ' +
        'The Insights block reports improvement (your later half of runs versus your earlier half) and ' +
        'consistency (100 minus the relative spread of your last 10 WPM values).'
    },
    {
      id: 'guest',
      chip: 'Guest mode',
      phrases: {
        'guest mode': 7,
        'without an account': 7,
        'without signing in': 7,
        'no account': 6,
        'stored on this device': 7,
        'stored locally': 7,
        'local storage': 6,
        'this browser': 6,
        'sign in to sync': 7,
        'sync across devices': 7,
        'where is my data': 7,
        'where does my data go': 7,
        'where is my progress': 6,
        'save my results': 6
      },
      keywords: { guest: 6, local: 2, device: 2, browser: 1, stored: 1, sync: 2, offline: 2 },
      chips: ['privacy', 'dashboard', 'signup', 'feedback'],
      answer:
        'Guest mode means you never signed in. Runs are saved to this browser\'s localStorage under ' +
        'typemasterProgress - the last 200 tests plus XP, quiz scores and streak - and uploads that failed ' +
        'while signed out wait in tm_pending_results until your next visit. Sound and theme preferences live ' +
        'in tm_sound and tm_theme.\n\n' +
        'Nothing syncs between devices until you sign in; the status line under the typing box says ' +
        '"Guest mode - stored on this device" while you type. The Dashboard\'s Profile tab has ' +
        '"Clear Local Device Data" to wipe it.'
    },
    {
      id: 'privacy',
      chip: 'Privacy & deletion',
      phrases: {
        'delete my data': 7,
        'delete my account': 7,
        'remove my account': 7,
        'erase my data': 7,
        'clear my data': 7,
        'delete everything': 7,
        'forget my data': 7,
        'data deletion': 7,
        'how do i delete': 7
      },
      keywords: { privacy: 6, delete: 2, deleted: 2, erased: 2, forget: 1, clear: 1 },
      chips: ['guest', 'feedback', 'support', 'dashboard'],
      answer:
        'Guest records never leave this browser: clear them from Dashboard → Profile → "Clear Local Device ' +
        'Data", which asks for confirmation first and never touches account records.\n\n' +
        'Account records live in the server database (or Firestore when Firebase is configured). This build ' +
        'has no self-service account deletion - an administrator can delete an account and everything it owns ' +
        'from the admin console. Feedback you send through this widget is stored with your name and email when ' +
        'you are signed in, or as a guest record when you are not, and admins can delete any entry.'
    },
    {
      id: 'test-settings',
      chip: 'Custom text & settings',
      phrases: {
        'custom text': 7,
        'my own text': 7,
        'paste my own': 7,
        'own text': 6,
        'change the text': 7,
        'change text': 7,
        'new text': 7,
        'different text': 6,
        'another text': 6,
        'change difficulty': 7,
        'change the difficulty': 7,
        'change duration': 7,
        'change the time': 6,
        'set the time': 6,
        'practice category': 7,
        'how long': 5,
        'own paragraph': 6,
        'restart the test': 7,
        'reset the test': 6,
        'start over': 5,
        'focus mode': 6
      },
      keywords: {
        custom: 4, paste: 3, difficulty: 3, duration: 3, category: 2, categories: 2
      },
      chips: ['test-basics', 'dashboard', 'feedback'],
      answer:
        'Everything lives in the Practice Settings panel above the live tiles.\n' +
        '- Category: General English, Education, Technology, Programming, Code Typing or Custom Text.\n' +
        '- Difficulty: Beginner / Intermediate / Advanced.\n' +
        '- Duration: 15s, 30s, 60s or 2m, or type 10-600 seconds in the custom field.\n\n' +
        'For your own passage pick the Custom Text category, paste into the box it reveals and press ' +
        'Load Custom Text - that restarts the run with your text (the typing input itself blocks paste). ' +
        'New Text (or Alt+N) swaps the passage for a fresh one. If a run is already going, category, ' +
        'difficulty and duration changes only apply after you restart with ↻ Retry (Alt+R) - the site says so ' +
        'with a toast. Focus Mode (Alt+F) hides everything except the typing card.'
    },
    {
      id: 'test-basics',
      chip: 'How the test works',
      phrases: {
        'how does the typing test work': 7,
        'how does the test work': 7,
        'how does this work': 6,
        'how does it work': 6,
        'what is this site': 6,
        'what does this site do': 7,
        'how do i start': 6,
        'start a test': 6,
        'how to start': 6,
        'begin a test': 6,
        'how it works': 6,
        'how do i use': 6,
        'first keystroke': 7,
        'when does the timer start': 7,
        'what happens': 5,
        'the rules': 5,
        'instructions': 5
      },
      keywords: {
        test: 2, typing: 1, start: 1, begin: 1, works: 1, work: 1,
        site: 1, timer: 1, clock: 1, paragraph: 2, keystroke: 3
      },
      chips: ['test-settings', 'formula-wpm', 'dashboard', 'feedback'],
      answer:
        'Pick a category, a difficulty and a duration, then press Start Test - or just start typing, because ' +
        'the clock begins on your first keystroke.\n\n' +
        'Type the highlighted text exactly as shown. Each finished paragraph is committed (its characters stay ' +
        'counted) and the next paragraph loads automatically; the run ends when the timer reaches zero, then ' +
        'the results modal shows WPM, accuracy, errors, XP, your typing level, a coach tip and a mistake ' +
        'analysis. Pasting is blocked during a run.\n\n' +
        'Shortcuts: Alt+R restarts, Alt+N loads new text, Alt+F toggles focus mode.'
    },
    {
      id: 'sound',
      chip: 'Sound toggle',
      phrases: {
        'sound effects': 6,
        'turn off the sound': 7,
        'turn on the sound': 7,
        'sound on': 6,
        'sound off': 6,
        'key sounds': 6
      },
      keywords: { sound: 5, mute: 4, audio: 4, volume: 3 },
      chips: ['test-basics', 'feedback'],
      answer:
        'The 🔊 Sound On / Sound Off button in Practice Settings toggles the key clicks, and the preference is ' +
        'stored in this browser as tm_sound. The tones are generated with the Web Audio API - there are no ' +
        'audio files - with a short click for each key, a buzz for a mistake and a chime when a run finishes.'
    }
  ];

  const TOPIC_BY_ID = {};
  TOPICS.forEach((topic) => { TOPIC_BY_ID[topic.id] = topic; });

  const DEFAULT_CHIPS = ['test-basics', 'formula-wpm', 'dashboard', 'feedback'];

  /* ---------------------------------------------------------
     INTENT MATCHING
  --------------------------------------------------------- */

  function normalise(text) {
    return String(text == null ? '' : text)
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function tokensOf(text) {
    const normalised = normalise(text);
    return normalised ? normalised.split(' ') : [];
  }

  /* Contiguous token match; single tokens accept a plural
     ("shortcut" matches "shortcuts", "level" matches "levels"). */
  function matchPhrase(tokens, phraseTokens) {
    if (!phraseTokens.length || phraseTokens.length > tokens.length) return false;

    if (phraseTokens.length === 1) {
      const wanted = phraseTokens[0];
      return tokens.some((token) => token === wanted || token.replace(/s$/, '') === wanted);
    }

    outer: for (let i = 0; i <= tokens.length - phraseTokens.length; i += 1) {
      for (let j = 0; j < phraseTokens.length; j += 1) {
        if (tokens[i + j] !== phraseTokens[j]) continue outer;
      }
      return true;
    }
    return false;
  }

  const PHRASE_CACHE = {};

  function compiled(list) {
    const key = JSON.stringify(list);
    if (!PHRASE_CACHE[key]) {
      PHRASE_CACHE[key] = Object.keys(list).map((phrase) => ({
        tokens: tokensOf(phrase),
        weight: list[phrase]
      }));
    }
    return PHRASE_CACHE[key];
  }

  function scoreTopic(topic, tokens) {
    let score = 0;
    let keywordHits = 0;

    const keywords = compiled(topic.keywords || {});
    for (const entry of keywords) {
      if (matchPhrase(tokens, entry.tokens)) {
        score += entry.weight;
        keywordHits += 1;
      }
    }

    const phrases = compiled(topic.phrases || {});
    for (const entry of phrases) {
      if (matchPhrase(tokens, entry.tokens)) score += entry.weight;
    }

    /* Two keywords of the same topic appearing together is a
       strong signal ("reset" + "password"). */
    if (keywordHits >= 2) score += 2;

    return score;
  }

  function answerFor(topic) {
    return topic.answer;
  }

  function matchTopic(text) {
    const tokens = tokensOf(text);
    if (!tokens.length) return null;

    let best = null;
    let bestScore = 0;
    const scores = {};

    TOPICS.forEach((topic) => {
      const score = scoreTopic(topic, tokens);
      scores[topic.id] = score;
      if (score > bestScore) {
        bestScore = score;
        best = topic;
      }
    });

    if (!best || bestScore < MATCH_THRESHOLD) return null;

    /* Pair merge: a confident second topic from a declared pair
       contributes its answer too ("wpm and accuracy"). */
    if (best.mergeWith) {
      for (const pair of best.mergeWith) {
        const other = TOPIC_BY_ID[pair.id];
        if (other && scores[pair.id] >= pair.min) {
          return { topic: best, text: answerFor(best) + '\n\n' + answerFor(other) };
        }
      }
    }

    return { topic: best, text: answerFor(best) };
  }

  /* ---------------------------------------------------------
     STATE + PERSISTENCE (sessionStorage, guarded)
  --------------------------------------------------------- */

  const state = {
    messages: [],
    flow: { step: 'idle', category: null }, /* idle | category | message */
    retry: null,                            /* { category, message } */
    pending: false,
    open: false
  };

  function emptyState() {
    return {
      messages: [{
        role: 'bot',
        text:
          "Hi — I'm the TypeMaster support assistant. I'm an offline bot that answers from this site's own " +
          "documentation: there is no human on chat here. Pick a topic below or type a question.",
        meta: 'Offline assistant · no live chat'
      }],
      flow: { step: 'idle', category: null },
      retry: null
    };
  }

  function sanitizeMessages(list) {
    if (!Array.isArray(list)) return null;
    const clean = [];
    for (const raw of list.slice(-MAX_MESSAGES)) {
      if (!raw || typeof raw !== 'object') continue;
      if (raw.role !== 'bot' && raw.role !== 'user') continue;
      if (typeof raw.text !== 'string' || !raw.text.length || raw.text.length > 4000) continue;

      const message = { role: raw.role, text: raw.text };
      if (raw.meta && typeof raw.meta === 'string' && raw.meta.length < 400) message.meta = raw.meta;
      if (raw.kind === 'ok' || raw.kind === 'error') message.kind = raw.kind;
      if (typeof raw.topicId === 'string' && TOPIC_BY_ID[raw.topicId]) message.topicId = raw.topicId;
      if (raw.link && typeof raw.link === 'object' &&
          typeof raw.link.href === 'string' && typeof raw.link.label === 'string' &&
          !/^\s*javascript:/i.test(raw.link.href) && raw.link.href.length < 300) {
        message.link = { href: raw.link.href, label: raw.link.label.slice(0, 120) };
      }
      clean.push(message);
    }
    return clean.length ? clean : null;
  }

  function loadState() {
    let raw = null;
    try {
      raw = window.sessionStorage.getItem(STORE_KEY);
    } catch (_) {
      return emptyState(); /* storage blocked: start fresh in memory */
    }
    if (!raw) return emptyState();
    if (raw.length > MAX_STORE_CHARS) {
      try { window.sessionStorage.removeItem(STORE_KEY); } catch (_) { /* ignore */ }
      return emptyState();
    }

    try {
      const data = JSON.parse(raw);
      if (!data || data.v !== 1) throw new Error('version');

      const messages = sanitizeMessages(data.messages);
      if (!messages) throw new Error('messages');

      const step = data.flow && data.flow.step;
      const flow = (step === 'category' || step === 'message')
        ? { step, category: (data.flow.category || null) }
        : { step: 'idle', category: null };

      const retry = data.retry &&
        typeof data.retry.category === 'string' &&
        typeof data.retry.message === 'string' &&
        data.retry.message.length <= FEEDBACK_MAX
        ? { category: data.retry.category, message: data.retry.message }
        : null;

      return { messages, flow, retry };
    } catch (_) {
      try { window.sessionStorage.removeItem(STORE_KEY); } catch (_) { /* ignore */ }
      return emptyState();
    }
  }

  function saveState() {
    try {
      const payload = JSON.stringify({
        v: 1,
        messages: state.messages.slice(-MAX_MESSAGES),
        flow: state.flow,
        retry: state.retry
      });
      if (payload.length > MAX_STORE_CHARS) {
        /* Oversized: keep only the newest half rather than failing. */
        const trimmed = JSON.stringify({
          v: 1,
          messages: state.messages.slice(-Math.ceil(MAX_MESSAGES / 2)),
          flow: state.flow,
          retry: null
        });
        if (trimmed.length > MAX_STORE_CHARS) {
          window.sessionStorage.removeItem(STORE_KEY);
          return;
        }
        window.sessionStorage.setItem(STORE_KEY, trimmed);
        return;
      }
      window.sessionStorage.setItem(STORE_KEY, payload);
    } catch (_) {
      /* Quota or blocked storage: the conversation still works in memory. */
    }
  }

  /* ---------------------------------------------------------
     DOM
  --------------------------------------------------------- */

  const els = {};

  function el(tag, className, attrs) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      Object.keys(attrs).forEach((key) => {
        if (attrs[key] === null || attrs[key] === undefined) return;
        if (key === 'text') node.textContent = attrs[key];
        else node.setAttribute(key, attrs[key]);
      });
    }
    return node;
  }

  function buildDOM() {
    els.launcher = el('button', 'tm-cb-launcher', {
      type: 'button',
      id: 'tmChatbotLauncher',
      'aria-label': 'Open support chat',
      'aria-expanded': 'false',
      'aria-controls': 'tmChatbotPanel',
      title: 'Support // TypeMaster',
      text: '💬'
    });

    els.panel = el('div', 'tm-cb-panel', {
      id: 'tmChatbotPanel',
      role: 'dialog',
      'aria-label': 'Support // TypeMaster'
    });

    /* header */
    const head = el('div', 'tm-cb-head');
    head.appendChild(el('span', 'tm-cb-dot', { 'aria-hidden': 'true' }));

    const title = el('div', 'tm-cb-title');
    title.appendChild(el('strong', null, { text: 'Support // TypeMaster' }));
    title.appendChild(el('small', null, { text: 'Offline assistant' }));
    head.appendChild(title);

    els.close = el('button', 'tm-cb-close', {
      type: 'button',
      'aria-label': 'Close support chat',
      text: '×'
    });
    head.appendChild(els.close);
    els.panel.appendChild(head);

    /* messages */
    els.msgs = el('div', 'tm-cb-msgs', { 'aria-live': 'off' });
    els.typing = el('div', 'tm-cb-typing', {
      hidden: 'hidden',
      'aria-hidden': 'true'
    });
    els.typing.appendChild(el('i'));
    els.typing.appendChild(el('i'));
    els.typing.appendChild(el('i'));
    els.msgs.appendChild(els.typing);
    els.panel.appendChild(els.msgs);

    /* polite live region for new messages */
    els.live = el('div', 'sr-only', {
      'aria-live': 'polite',
      'aria-atomic': 'true'
    });
    els.panel.appendChild(els.live);

    /* quick replies */
    els.chips = el('div', 'tm-cb-chips');
    els.panel.appendChild(els.chips);

    /* composer */
    const composer = el('div', 'tm-cb-composer');
    const row = el('div', 'tm-cb-composer-row');

    els.input = el('textarea', 'tm-cb-input', {
      id: 'tmChatbotInput',
      rows: '2',
      'aria-label': 'Type your question',
      placeholder: 'Ask about the typing test…',
      spellcheck: 'false'
    });

    els.send = el('button', 'tm-cb-send', {
      type: 'button',
      'aria-label': 'Send message',
      text: '➤'
    });

    row.appendChild(els.input);
    row.appendChild(els.send);
    composer.appendChild(row);

    const foot = el('div', 'tm-cb-foot');
    els.hint = el('span', 'tm-cb-hint');
    els.count = el('span', 'tm-cb-count', { hidden: 'hidden', text: '' });
    foot.appendChild(els.hint);
    foot.appendChild(els.count);
    composer.appendChild(foot);

    els.panel.appendChild(composer);

    document.body.appendChild(els.launcher);
    document.body.appendChild(els.panel);
  }

  /* ---------------------------------------------------------
     RENDERING
  --------------------------------------------------------- */

  function messageNode(message) {
    const wrap = el('div', 'tm-cb-msg ' + (message.role === 'user'
      ? 'tm-cb-msg--user'
      : 'tm-cb-msg--bot'));

    let bubbleClass = 'tm-cb-bubble';
    if (message.kind === 'ok') bubbleClass += ' tm-cb-bubble--ok';
    if (message.kind === 'error') bubbleClass += ' tm-cb-bubble--error';

    const bubble = el('div', bubbleClass);
    bubble.appendChild(document.createTextNode(message.text));

    if (message.meta) {
      bubble.appendChild(el('span', 'tm-cb-meta', { text: message.meta }));
    }

    if (message.link) {
      const row = el('span', 'tm-cb-linkrow');
      const link = el('a', 'tm-cb-link', {
        href: message.link.href,
        text: message.link.label
      });
      row.appendChild(link);
      bubble.appendChild(row);
    }

    wrap.appendChild(bubble);
    return wrap;
  }

  function scrollToEnd() {
    els.msgs.scrollTop = els.msgs.scrollHeight;
  }

  function renderAll() {
    Array.from(els.msgs.querySelectorAll('.tm-cb-msg')).forEach((node) => node.remove());
    state.messages.forEach((message) => {
      els.msgs.insertBefore(messageNode(message), els.typing);
    });
    scrollToEnd();
  }

  function announce(text) {
    els.live.textContent = '';
    window.setTimeout(() => { els.live.textContent = text; }, 30);
  }

  function pushMessage(message) {
    state.messages.push(message);
    if (state.messages.length > MAX_MESSAGES) {
      state.messages = state.messages.slice(-MAX_MESSAGES);
    }
    els.msgs.insertBefore(messageNode(message), els.typing);
    scrollToEnd();
    saveState();
    if (message.role === 'bot') announce(message.text);
  }

  function bot(text, options) {
    pushMessage(Object.assign({ role: 'bot', text }, options || {}));
  }

  function user(text) {
    pushMessage({ role: 'user', text });
  }

  function chipLabel(topic) {
    return topic.chip || topic.id;
  }

  function setChips(items) {
    els.chips.textContent = '';
    (items || []).forEach((item) => {
      const button = el('button', 'tm-cb-chip' + (item.accent ? ' tm-cb-chip--accent' : '') +
        (item.danger ? ' tm-cb-chip--danger' : ''), {
        type: 'button',
        text: item.label,
        disabled: state.pending ? 'disabled' : null
      });
      button.addEventListener('click', () => onChip(item));
      els.chips.appendChild(button);
    });
  }

  function topicChips(topic) {
    const ids = (topic && topic.chips) || DEFAULT_CHIPS;
    return ids
      .map((id) => TOPIC_BY_ID[id])
      .filter(Boolean)
      .map((t) => ({ label: chipLabel(t), topic: t }));
  }

  function categoryChips() {
    return CATEGORIES.map((category) => ({
      label: category.label,
      category: category.id,
      accent: true
    })).concat([{ label: 'Cancel', cancel: true, danger: true }]);
  }

  function renderChips() {
    if (state.pending) {
      /* keep the current chips on screen but disabled */
      Array.from(els.chips.children).forEach((node) => { node.disabled = true; });
      return;
    }
    if (state.flow.step === 'category') { setChips(categoryChips()); return; }

    if (state.flow.step === 'message') {
      const items = [];
      if (state.retry) items.push({ label: 'Retry', retry: true, accent: true });
      items.push({ label: 'Cancel', cancel: true, danger: true });
      setChips(items);
      return;
    }

    const lastBot = [...state.messages].reverse().find((m) => m.role === 'bot');
    const lastTopic = lastBot && lastBot.topicId ? TOPIC_BY_ID[lastBot.topicId] : null;
    setChips(topicChips(lastTopic));
  }

  function setPending(pending) {
    state.pending = pending;
    els.input.disabled = pending;
    els.send.disabled = pending;
    Array.from(els.chips.children).forEach((node) => { node.disabled = pending; });
    if (pending) showTyping();
    else hideTyping();
  }

  function showTyping() {
    els.typing.hidden = false;
    scrollToEnd();
  }

  function hideTyping() {
    els.typing.hidden = true;
  }

  function setHint(text, isError) {
    els.hint.textContent = text || '';
    els.hint.classList.toggle('is-error', Boolean(isError));
    if (text) {
      window.clearTimeout(setHint._timer);
      setHint._timer = window.setTimeout(() => setHint(''), 3200);
    }
  }

  function updateCounter() {
    const inFeedback = state.flow.step === 'message';
    els.count.hidden = !inFeedback;
    if (!inFeedback) return;

    const length = els.input.value.length;
    els.count.textContent = `${length} / ${FEEDBACK_MAX}`;
    els.count.classList.toggle('is-over', length > FEEDBACK_MAX);
    els.count.classList.toggle('is-warn', length >= FEEDBACK_MAX - 200 && length <= FEEDBACK_MAX);
  }

  /* ---------------------------------------------------------
     OPEN / CLOSE + FOCUS MANAGEMENT
  --------------------------------------------------------- */

  function isOpen() {
    return state.open;
  }

  function modalVisible() {
    return Boolean(document.querySelector('.modal:not(.hidden)'));
  }

  function focusables() {
    return Array.from(els.panel.querySelectorAll('button, [href], textarea, input, select'))
      .filter((node) => !node.disabled && node.getClientRects().length > 0);
  }

  function onPanelKeydown(event) {
    if (event.key !== 'Tab' || !isOpen()) return;

    const nodes = focusables();
    if (!nodes.length) return;

    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || !els.panel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !els.panel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  function onDocumentClick(event) {
    if (!isOpen()) return;
    const target = event.target;
    if (els.panel.contains(target) || els.launcher.contains(target)) return;
    closePanel();
  }

  function openPanel() {
    if (state.open) return;
    state.open = true;

    els.panel.classList.add('is-open');
    els.launcher.setAttribute('aria-expanded', 'true');
    els.launcher.setAttribute('aria-label', 'Close support chat');

    document.addEventListener('click', onDocumentClick);
    els.panel.addEventListener('keydown', onPanelKeydown);

    renderChips();
    scrollToEnd();
    window.setTimeout(() => els.input.focus(), prefersReducedMotion() ? 0 : 60);
  }

  function closePanel() {
    if (!state.open) return;
    state.open = false;

    els.panel.classList.remove('is-open');
    els.launcher.setAttribute('aria-expanded', 'false');
    els.launcher.setAttribute('aria-label', 'Open support chat');

    document.removeEventListener('click', onDocumentClick);
    els.panel.removeEventListener('keydown', onPanelKeydown);

    els.launcher.focus();
  }

  /* Capture phase so script.js / js/admin.js still receive the
     Escape that closes their modals: when a modal is visible we
     deliberately do nothing here. */
  function onDocumentKeydown(event) {
    if (event.key !== 'Escape' || !isOpen()) return;
    if (modalVisible()) return;
    closePanel();
  }

  /* ---------------------------------------------------------
     FEEDBACK FLOW
  --------------------------------------------------------- */

  function startFeedbackFlow() {
    state.flow = { step: 'category', category: null };
    state.retry = null;
    saveState();
    bot('What kind of message is this? Pick a category - it decides where it lands in the admin console.');
    renderChips();
    updateCounter();
  }

  function cancelFlow() {
    state.flow = { step: 'idle', category: null };
    state.retry = null;
    saveState();
    bot('Cancelled. What else can I help with?');
    renderChips();
    updateCounter();
  }

  function chooseCategory(value) {
    const category = CATEGORIES.find((entry) => entry.id === value);
    if (!category) return;

    state.flow = { step: 'message', category: category.id };
    saveState();
    bot(`Category set to ${category.label}. Now type your message (${FEEDBACK_MIN}-${FEEDBACK_MAX} characters).`);
    renderChips();
    updateCounter();
    els.input.focus();
  }

  function submitFeedback(category, message) {
    setPending(true);

    const api = window.TM && window.TM.api && window.TM.api.feedback;
    const request = api
      ? api.create(category, message)
      : Promise.reject(Object.assign(new Error('The feedback API is not available on this page.'), { status: 0 }));

    Promise.resolve(request)
      .then((data) => {
        setPending(false);
        state.flow = { step: 'idle', category: null };
        state.retry = null;
        saveState();

        /* Success is only reported once the call actually resolved. */
        const text = (data && data.message) ? data.message : 'Feedback stored.';
        const meta = data && data.id !== undefined && data.id !== null
          ? `Reference id: ${data.id}`
          : null;
        bot(text, meta ? { kind: 'ok', meta } : { kind: 'ok' });
        renderChips();
        updateCounter();
      })
      .catch((error) => {
        setPending(false);
        state.retry = { category, message };
        saveState();

        const status = error && error.status;
        const text = (error && error.message) || 'Request failed. Please try again.';

        if (status === 401) {
          /* Firebase guest mode: firestore.rules only allows signed-in
             creates, so say so plainly instead of faking success. */
          bot(`${text} Sign in to send feedback from this device.`, {
            kind: 'error',
            link: { href: 'login.html', label: 'Go to sign in' },
            meta: 'Not sent'
          });
        } else if (status === 429) {
          bot(text, { kind: 'error', meta: 'Not sent' });
        } else {
          bot(text, { kind: 'error', meta: 'Not sent' });
        }

        renderChips();
        updateCounter();
      });
  }

  function handleFeedbackText(text) {
    const trimmed = text.trim();

    if (trimmed.length < FEEDBACK_MIN) {
      bot(`Your message must be at least ${FEEDBACK_MIN} characters.`, { kind: 'error' });
      return;
    }
    if (trimmed.length > FEEDBACK_MAX) {
      bot(`Your message must be ${FEEDBACK_MAX} characters or fewer.`, { kind: 'error' });
      return;
    }

    const category = state.flow.category || (state.retry && state.retry.category) || 'other';
    submitFeedback(category, trimmed);
  }

  /* ---------------------------------------------------------
     MESSAGE ROUTING
  --------------------------------------------------------- */

  function onChip(item) {
    if (state.pending) return;

    if (item.cancel) { cancelFlow(); return; }

    if (item.retry && state.retry) {
      const { category, message } = state.retry;
      user('Retry');
      submitFeedback(category, message);
      return;
    }

    if (item.category) {
      user(item.label);
      chooseCategory(item.category);
      return;
    }

    if (item.topic) {
      user(item.label);
      answerTopic(item.topic);
    }
  }

  function answerTopic(topic, text) {
    if (topic.action === 'feedback') {
      startFeedbackFlow();
      return;
    }

    bot(text || answerFor(topic), { topicId: topic.id });
    saveState();
    renderChips();
  }

  function handleFreeText(text) {
    const trimmed = text.trim();

    if (!trimmed) {
      setHint('Type a message first.', true);
      els.input.focus();
      return;
    }

    user(trimmed);

    if (state.flow.step === 'category') {
      const normalised = normalise(trimmed);
      const match = CATEGORIES.find((category) =>
        normalised === category.id || normalised === normalise(category.label));

      if (match) {
        chooseCategory(match.id);
      } else {
        bot('Please pick one of the four categories below.');
        renderChips();
      }
      return;
    }

    if (state.flow.step === 'message') {
      handleFeedbackText(trimmed);
      return;
    }

    /* Small staggered "typing…" pause before the reply. */
    setPending(true);
    const delay = prefersReducedMotion() ? 0 : 420 + Math.floor(Math.random() * 340);

    window.setTimeout(() => {
      const match = matchTopic(trimmed);
      setPending(false);

      if (match) {
        answerTopic(match.topic, match.text);
      } else {
        bot(
          "I don't have an answer for that one - I'm an offline assistant with a fixed set of topics. " +
          'Here is what I can help with:\n' +
          FALLBACK_TOPICS.map((topic) => `• ${topic}`).join('\n')
        );
      }

      saveState();
      renderChips();
    }, delay);
  }

  /* ---------------------------------------------------------
     WIRING
  --------------------------------------------------------- */

  function wire() {
    els.launcher.addEventListener('click', () => {
      if (state.open) closePanel();
      else openPanel();
    });

    els.close.addEventListener('click', closePanel);

    els.send.addEventListener('click', () => {
      if (state.pending) return;
      const text = els.input.value;
      if (!text.trim()) {
        setHint('Type a message first.', true);
        els.input.focus();
        return;
      }
      els.input.value = '';
      updateCounter();
      handleFreeText(text);
    });

    els.input.addEventListener('input', () => {
      updateCounter();
      if (els.hint.textContent) setHint('');
    });

    els.input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey) return; /* Shift+Enter = newline */
      event.preventDefault();
      if (state.pending) return;

      const text = els.input.value;
      if (!text.trim()) {
        setHint('Type a message first.', true);
        return;
      }
      els.input.value = '';
      updateCounter();
      handleFreeText(text);
    });

    document.addEventListener('keydown', onDocumentKeydown, true);
  }

  /* ---------------------------------------------------------
     BOOT
  --------------------------------------------------------- */

  function boot() {
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
      return;
    }

    const restored = loadState();
    state.messages = restored.messages;
    state.flow = restored.flow;
    state.retry = restored.retry;

    buildDOM();
    renderAll();
    renderChips();
    updateCounter();
    wire();

    /* A conversation restored mid-category keeps asking. */
    if (state.flow.step === 'category') {
      bot('Pick a category to continue.');
      renderChips();
    } else if (state.flow.step === 'message') {
      renderChips();
    }
  }

  boot();
})();
