'use strict';

/* =========================================================
   TYPEMASTER - CORE FRONTEND
   Typing engine, shortcut quiz, trainer, theme, sound.
   Requires js/api.js to be loaded first.
========================================================= */

/* ---------------------------------------------------------
   THEME
   Handled centrally by js/api.js (TM.init -> initTheme) so the
   control works identically on every page. Kept as a no-op hook
   for backwards compatibility with older includes.
--------------------------------------------------------- */

/* ---------------------------------------------------------
   LOCAL STORAGE HELPERS (guest / offline records)
--------------------------------------------------------- */

function getData(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (_) {
    return fallback;
  }
}

function saveData(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {
    /* storage full or blocked: never break the UI */
  }
}

function getProgress() {
  const stored = getData('typemasterProgress', {});
  return {
    tests: Array.isArray(stored.tests) ? stored.tests : [],
    totalXP: Number(stored.totalXP) || 0,
    quizScores: Array.isArray(stored.quizScores) ? stored.quizScores : [],
    lastPractice: stored.lastPractice || null,
    streak: Number(stored.streak) || 0
  };
}

/* ---------------------------------------------------------
   LEVEL SYSTEM
--------------------------------------------------------- */

function getTypingLevel(wpm) {
  if (wpm >= 70) return { name: 'TYPING MASTER', next: 'You have reached the highest typing level!' };
  if (wpm >= 50) return { name: 'ADVANCED', next: `Need ${70 - wpm} more WPM to become Typing Master.` };
  if (wpm >= 30) return { name: 'INTERMEDIATE', next: `Need ${50 - wpm} more WPM to reach Advanced level.` };
  return { name: 'BEGINNER', next: `Need ${Math.max(1, 30 - wpm)} more WPM to reach Intermediate level.` };
}

/* ---------------------------------------------------------
   SOUND (WebAudio, no assets, can be disabled)
--------------------------------------------------------- */

const Sound = {
  enabled: localStorage.getItem('tm_sound') !== '0',
  ctx: null,
  last: 0,

  ensure() {
    if (!this.enabled) return null;
    try {
      if (!this.ctx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        this.ctx = new Ctx();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    } catch (_) {
      return null;
    }
  },

  tone(freq, duration, type, volume, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.03);
  },

  key() {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.last < 35) return;
    this.last = now;
    this.tone(1180, 0.035, 'triangle', 0.02);
  },

  error() {
    if (!this.enabled) return;
    this.tone(190, 0.1, 'sawtooth', 0.035);
  },

  done() {
    if (!this.enabled) return;
    this.tone(720, 0.14, 'sine', 0.06);
    this.tone(980, 0.2, 'sine', 0.05, 0.12);
  }
};

function renderSoundButton() {
  const btn = document.getElementById('soundBtn');
  if (!btn) return;
  btn.textContent = Sound.enabled ? '🔊 Sound On' : '🔇 Sound Off';
  btn.setAttribute('aria-pressed', String(Sound.enabled));
}

renderSoundButton();

document.addEventListener('click', (event) => {
  const btn = event.target.closest('#soundBtn');
  if (!btn) return;
  Sound.enabled = !Sound.enabled;
  localStorage.setItem('tm_sound', Sound.enabled ? '1' : '0');
  renderSoundButton();
  if (Sound.enabled) Sound.tone(880, 0.08, 'sine', 0.05);
  window.TM && window.TM.toast(Sound.enabled ? 'Sound effects enabled.' : 'Sound effects disabled.', 'info', 1800);
});

/* ---------------------------------------------------------
   HERO STATS (account data first, local data as guest)
--------------------------------------------------------- */

function updateHeroStats() {
  const bestEl = document.getElementById('heroBestWpm');
  const accEl = document.getElementById('heroBestAccuracy');
  const streakEl = document.getElementById('heroStreak');
  if (!bestEl) return;

  const TM = window.TM;
  if (TM && TM.state.user && TM.state.user.stats) {
    const stats = TM.state.user.stats;
    bestEl.textContent = `${stats.bestWpm} WPM`;
    accEl.textContent = `${Math.round(stats.averageAccuracy)}%`;
  } else {
    const progress = getProgress();
    const tests = progress.tests || [];
    bestEl.textContent = tests.length ? `${Math.max(...tests.map((t) => t.wpm))} WPM` : '0 WPM';
    accEl.textContent = tests.length ? `${Math.max(...tests.map((t) => t.accuracy))}%` : '0%';
  }

  if (streakEl) {
    if (TM && TM.state.user) {
      TM.api
        .get('/api/stats/overview')
        .then((data) => {
          streakEl.textContent = `${data.streak} Day${data.streak === 1 ? '' : 's'}`;
        })
        .catch(() => {
          const progress = getProgress();
          streakEl.textContent = `${progress.streak || 0} Days`;
        });
    } else {
      const progress = getProgress();
      streakEl.textContent = `${progress.streak || 0} Days`;
    }
  }
}

/* ---------------------------------------------------------
   DAILY CHALLENGE
--------------------------------------------------------- */

async function loadDailyChallenge() {
  const text = document.getElementById('challengeText');
  const card = document.querySelector('.daily-challenge');
  if (!text) return;

  try {
    const challenge = await window.TM.api.get('/api/challenge');
    text.textContent = challenge.text;

    if (card) {
      card.classList.toggle('completed', challenge.completed);
      const reward = card.querySelector('.challenge-reward strong');
      if (reward) reward.textContent = challenge.completed ? 'DONE ✓' : `+${challenge.xpReward} XP`;
      const note = card.querySelector('.challenge-text p');
      if (note) {
        note.textContent = challenge.completed
          ? 'Challenge completed today. Outstanding work.'
          : 'Complete it and earn XP for your TypeMaster profile.';
      }
    }
  } catch (_) {
    /* Keep the static fallback copy already present in the markup. */
  }
}

/* =========================================================
   TYPING TEXT DATABASE
========================================================= */

window.typingTexts = {

  general: {
    easy: [
      'Practice makes progress. Every small effort helps you become better and more confident.',
      'Learning a new skill takes time, patience, and regular practice every single day.',
      'Success does not happen overnight. It grows from consistent effort and good habits.',
      'A calm mind and a steady hand can solve problems that hurry and panic cannot.',
      'Small steps every day will take you further than one giant leap taken once.',
      'Set one small goal each day and finish it before you check your messages.',
      'Tidy your desk, clear your mind, and start the hardest task first today.',
      'Read a little every day and your pool of words will keep on growing.',
      'Kind words cost nothing, yet they can lift a person for the entire day.',
      'When a task feels heavy, split it into small parts and finish one first.',
      'Good sleep, fresh air, and steady practice make difficult days feel much lighter.',
      'Write your plan down, keep it short, and cross items off as you go.',
      'Every expert once felt unsure, so keep going even when progress feels slow.',
      'Turn off notifications for ten minutes and see how much you can finish.',
      'A quiet voice that keeps trying will always beat a loud voice that quits.'
    ],
    medium: [
      'Typing is an important digital skill that helps students work faster, communicate clearly, and complete assignments more efficiently, and it remains useful in every subject they study.',
      'Consistency is more powerful than motivation because small actions repeated every day can create remarkable long term results that bursts of enthusiasm alone never deliver.',
      'Technology gives students access to knowledge, creative tools, and opportunities that were difficult to imagine only a few years ago.',
      'The ability to type accurately under pressure separates good students from great ones, because thought should never wait for the hands to catch up.',
      'Building a reliable routine is the quiet advantage behind every fast typist you admire on the leaderboard, because steady habits keep improving even when motivation fades.',
      'A focused study session beats several hours of distracted scrolling, because your brain only remembers the work it actively engages with.',
      'Speed without accuracy is wasted motion, so slow down at first and let precision become the habit that carries you forward.',
      'Learning in short bursts with regular breaks keeps your attention sharp and helps new information settle into long term memory.',
      'The students who improve fastest treat mistakes as useful feedback rather than failure, and they review each error before moving on.',
      'A keyboard becomes an extension of your thinking when you practise daily, so your ideas flow onto the screen without hesitation.',
      'Good habits remove the need for willpower, which is why successful learners schedule their practice at the same time each day.',
      'Explaining a concept in your own words reveals the gaps in your understanding, and those gaps show you exactly what to review.',
      'Digital tools save time only when you learn them deliberately, so spend a week mastering shortcuts instead of clicking through menus.',
      'Progress is rarely dramatic, yet small gains in accuracy and speed compound quietly until one day the work simply feels easy.',
      'Planning tomorrow before you finish today keeps your mornings calm and gives every single study session a clear, purposeful direction.'
    ],
    hard: [
      'Developing excellent typing accuracy requires concentration, steady rhythm, and patient error correction, because speed is really the result of habits that form slowly beneath the surface. When you type the same correct patterns thousands of times, your fingers begin to anticipate the next letter before your conscious mind has finished the word, and fluency follows almost automatically.',
      'Professional typists understand that rhythmic precision, ergonomic posture, and deliberate correction compound into extraordinary velocity over several months of disciplined training. They also know that accuracy always comes first, because every mistake you repeat becomes a habit you must later unlearn, and unlearning takes far longer than learning ever did in the first place.',
      'The ability to communicate ideas efficiently through a keyboard can significantly improve productivity, especially when students work with long reports, detailed research, programming tasks, and digital collaboration. Because thought moves faster than fingers, any delay between an idea and its written form interrupts the flow of reasoning, which is why fluent typing supports better thinking as well as faster output.',
      'Consistency quietly outperforms intensity in every skill that matters, because short daily sessions keep the material fresh while long irregular cramming sessions mostly produce fatigue and frustration. When you return to the same practice each day, your brain treats it as important, strengthens the relevant pathways overnight, and hands you back a slightly sharper version of the skill tomorrow morning.',
      'Modern learners are surrounded by notifications, feeds, and endless tabs, each competing for the attention that deep work quietly requires. Protecting your focus is therefore a skill in itself: silence the alerts, close the extra windows, and give one task your full presence for a measured stretch of time before you allow anything else to interrupt.',
      'Feedback is only useful when you act on it, which is why reviewing your results matters more than collecting them. After each attempt, spend a moment identifying the two or three patterns that cost you the most time, then design a small exercise that targets exactly those weaknesses until they stop appearing in your results.',
      'Technology changes quickly, but the fundamentals of learning it remain surprisingly stable: understand the goal, break the problem down, practise the difficult part, and reflect on what went wrong. People who master new tools follow this loop almost instinctively, while those who chase every shortcut without understanding the foundation find themselves lost again the moment the interface changes.',
      'Confidence in any skill grows from evidence rather than hope, and the evidence comes from measurable progress recorded honestly over weeks. Keep a simple log of your scores, notice the slow upward trend, and resist the urge to compare your beginning with somebody else\'s middle, because comparison rarely teaches anything useful and often simply steals the motivation you need.',
      'A balanced routine protects you from burnout by mixing demanding practice with genuine rest, because the mind consolidates new skills during downtime rather than during the session itself. Serious learners therefore schedule breaks as carefully as they schedule work, stepping away before exhaustion arrives so that they return with curiosity intact and energy still available for the difficult material.',
      'Writing clearly is mostly thinking clearly, because the keyboard exposes every half finished idea the moment you try to put it into words. When your sentences tumble out in disorder, the problem is rarely the typing itself; instead, you need to pause, decide what you mean, and then let your fingers follow the structure that your mind has already built.',
      'The most satisfying progress often happens out of sight, when weeks of unremarkable practice suddenly click into a single fluent performance that feels effortless. Nothing magical occurred on that day; rather, hundreds of small corrections accumulated quietly until the correct movement became the easiest one available, and your fingers simply chose it without asking your conscious mind for permission.',
      'Ultimately, the difference between a struggling typist and a fluent one is not talent but the amount of deliberate, focused repetition each has performed. Talent may set the starting point, yet consistent effort determines almost everything that follows, which means every single correct line you finish today is quietly buying speed for the version of you that types next month.'
    ]
  },

  education: {
    easy: [
      'Education helps people develop knowledge, confidence, and useful skills for the future.',
      'Students learn best when they stay curious and practice regularly.',
      'Reading every day expands your vocabulary and improves your concentration.',
      'A good question is often more valuable than a quick answer.',
      'Homework is easier when you start it soon after the lesson ends.',
      'Taking clear notes in class saves hours of review before a test.',
      'Teachers respect students who ask for help before the deadline arrives.',
      'A library card opens a world of ideas for almost no cost.',
      'Group study works well when everyone arrives prepared and ready to explain.',
      'Practice tests show you exactly which topics still need more attention.',
      'Finishing a degree takes patience, but every course moves you closer.',
      'Curious minds remember more because they connect new facts to old ones.'
    ],
    medium: [
      'Effective learning is not about memorizing everything quickly. It is about understanding concepts, practicing them, and applying knowledge in real situations.',
      'A good student balances academic learning with practical skills such as communication, technology, problem solving, and time management, because together they prepare a person for real work.',
      'Curiosity turns ordinary lessons into discoveries, and disciplined review turns those discoveries into lasting understanding that survives the exam and stays available for years.',
      'Students who space their study across several days remember far more than those who cram the night before an exam.',
      'Asking for feedback early in a project gives you time to improve, instead of discovering your mistakes when the deadline is gone.',
      'The strongest learners treat confusion as a signal to slow down and investigate, rather than proof that the subject is beyond them.',
      'Writing summaries after each chapter forces your brain to organise ideas, and organised ideas are far easier to recall under pressure.',
      'Good questions often start with why or how, because those words push you past memorising facts towards genuine understanding of causes.',
      'Learning a subject alongside a real project gives the theory a purpose, and purpose is the most reliable motivator students ever find.',
      'Reviewing old material just before it fades keeps knowledge available for years, which is exactly what serious examinations demand of you.'
    ],
    hard: [
      'Modern education requires students to become independent learners who can evaluate information critically, develop reasoned arguments, and adapt to rapidly changing technologies without losing sight of fundamental principles. The classroom can provide guidance and structure, but lasting understanding is built later, when you revisit difficult ideas alone, test them against new evidence, and slowly transform fragile recall into confident knowledge.',
      'Examination pressure reveals the difference between familiarity and mastery, because recognising an answer during quiet revision is far easier than producing it under a clock. Students who test themselves repeatedly, without notes and with honest scoring, discover the gaps while there is still time to repair them, and they walk into the hall already knowing what they know.',
      'Collaborative learning works best when each member arrives prepared and willing to explain their own reasoning, because teaching a concept to someone else exposes every weakness your private notes managed to hide. Discussion then becomes a workshop where ideas are tested, corrected, and rebuilt, rather than a social hour where the strongest voice quietly carries everyone else along.',
      'Curiosity is the engine of durable education, because information gathered to answer a question you genuinely care about is information your mind keeps returning to unprompted. Educators who spark that question, and then step back to let the learner pursue it, create independent thinkers who no longer need constant supervision to continue growing.',
      'Time management separates overwhelmed students from calm ones, because the work itself rarely changes while the schedule around it decides whether it feels manageable. Blocking specific hours for specific tasks, protecting those blocks from distraction, and finishing with a short review turns a chaotic week into a sequence of small, achievable victories.',
      'Feedback should be treated as raw material rather than a verdict, because even careless comments usually contain one useful clue about what to improve next. Students who collect suggestions from teachers, peers, and their own recordings, then sort them by frequency, quickly discover which habits are costing them the most and which strengths to keep.',
      'Digital research has made information abundant and attention scarce, which means the modern student needs judgement more than ever before. Evaluating sources, checking authorship, comparing claims against evidence, and recognising persuasive design are no longer optional extras; they are the basic literacy that determines whether the internet becomes a library or a distraction.',
      'The habits formed during early education tend to persist into every later stage of life, because discipline, curiosity, and respect for evidence are learned behaviours rather than fixed traits. A student who masters the habit of finishing what was started, reviewing what was learned, and asking what was missed carries that advantage into every career that follows.'
    ]
  },

  technology: {
    easy: [
      'Technology is changing the way people learn, work, communicate, and solve problems.',
      'Digital skills are becoming increasingly important in almost every career.',
      'A smart phone is a powerful tool when you use it with a clear purpose.',
      'Cloud storage keeps your files safe even if your laptop breaks.',
      'Strong passwords protect your accounts from most common online attacks.',
      'Video calls let teams in different countries work as one.',
      'Robots do repetitive jobs so people can focus on creative work.',
      'Wireless headphones connect to your devices without any messy cables.',
      'An update usually fixes problems and makes your apps run better.',
      'Sensors in modern cars help drivers stay in their lane safely.',
      'Streaming lets you watch a film without waiting for a download.',
      'A tablet is light enough to carry and big enough to read on.'
    ],
    medium: [
      'Artificial intelligence, cloud computing, cybersecurity, and web development are creating new opportunities for students and professionals around the world every single year.',
      'Understanding technology does not require knowing everything. Curiosity and continuous learning are more important than memorizing every technical detail you might ever meet.',
      'Automation removes the dull, repetitive parts of a job, which frees people to spend their attention on judgement, design, and care.',
      'Every connected device collects some data, so understanding privacy settings is now as important as knowing how to install an app.',
      'The best technology feels invisible because it removes friction instead of adding features, which is why simplicity often beats raw power.',
      'Learning to troubleshoot a device yourself saves money and time, because the answer is usually a setting, a cable, or a restart.',
      'Remote work succeeded because messaging, documents, and video calls moved online, yet teams still have to agree on how those tools get used.',
      'Energy efficiency has become a design requirement, because data centres and devices consume as much electricity as entire cities once did.',
      'Open source software lets anyone inspect, improve, and share the tools they depend on, which quietly powers much of the modern internet.',
      'Wearable health trackers turn daily movement into useful feedback, provided you treat the numbers as guidance rather than medical diagnosis.'
    ],
    hard: [
      'The rapid development of emerging technologies forces individuals to continuously update their skills while understanding the ethical and social consequences of digital innovation. Tools that arrive as novelties reshape industries within a few years, so the responsible learner studies not only how a system works, but who benefits from it, who carries the risk, and what happens when it fails.',
      'Cloud computing changed the economics of software, because renting storage and processing power costs far less than building a data centre, and capacity can grow with demand. Yet that convenience introduces new questions about where information physically lives, which laws apply to it, and how quickly a service can disappear when a company changes its strategy.',
      'Cybersecurity is less about perfect defence than about limiting damage, because no network stays sealed forever and attackers only need one overlooked weakness. Good practice therefore combines strong passwords, timely updates, sensible permissions, and calm habits, so that a single mistake becomes a recoverable incident instead of a headline, a lawsuit, and months of lost trust.',
      'Artificial intelligence now assists with writing, diagnosis, design, and analysis, yet it still reflects the data and decisions of the people who built it. Treating its output as a starting point rather than an authority keeps human judgement in the loop, which matters most in the situations where an error would be hardest to reverse.',
      'The internet connected the world faster than it taught the world how to disagree, which is why digital literacy now includes emotional skill as much as technical ability. Reading tone accurately, verifying claims before sharing them, and stepping away from a heated thread are deliberate acts of self control that many people still have to learn.',
      'Every convenient service sits on a chain of invisible infrastructure, from undersea cables to cooling systems and the technicians who watch them through the night. Understanding that chain changes how you use technology, because a moment of patience with a slow server is really a moment of respect for the people and machines behind it.',
      'Accessibility features are often designed for a specific group and then enjoyed by everyone, because captions help noisy rooms, larger text helps bright sunlight, and voice control helps any situation where your hands are occupied. Building technology with the widest range of users in mind therefore produces products that feel more thoughtful for all.',
      'Sustainable technology will be judged not by its features alone but by the energy, materials, and human labour required to keep it running. Devices that last longer, repair more easily, and consume less power during idle hours quietly matter more than any annual upgrade cycle marketed as progress.'
    ]
  },

  programming: {
    easy: [
      'Programming teaches people how to break complex problems into smaller and manageable steps.',
      'A good programmer learns from errors and improves code through testing and practice.',
      'Variables give your program a place to remember useful information.',
      'Loops let the computer repeat a task without copy and paste.',
      'Functions group related steps so you can reuse them later.',
      'Reading other people\'s code is one of the fastest ways to learn.',
      'Comments explain your intent to teammates and to your future self.',
      'A simple program that works beats a clever one that crashes.',
      'Debugging gets easier when you print values and check your guesses.',
      'Every large application started as a small script that solved one problem.'
    ],
    medium: [
      'Building projects is one of the best ways to learn programming because practical experience helps developers understand how different concepts work together.',
      'Clean code should be readable, organized, maintainable, and easy for other developers to understand, because most of the work in a project happens after the first version ships.',
      'Version control lets a team explore risky ideas freely, because every experiment can be undone and every change keeps a clear history.',
      'Writing tests before the implementation sounds slow at first, yet it clarifies the goal and catches regressions long after the original author leaves.',
      'Choosing meaningful names removes the need for lengthy comments, because a well named function often describes its own purpose in plain language.',
      'Small pull requests are easier to review, safer to merge, and simpler to revert when an unexpected problem finally appears in production.',
      'Performance work should follow measurement, because intuition about which line is slow is wrong surprisingly often and profiling takes only minutes.',
      'Every bug report is a small gift, because it describes a path through your code that you never thought a real person would take.',
      'Reading documentation carefully saves hours of guessing, especially when the examples reveal default values and edge cases the parameter names hide.',
      'Pairing on a difficult problem spreads knowledge across the team and turns silent assumptions into spoken decisions that everyone can question.'
    ],
    hard: [
      'Software development involves more than writing code, because developers must elicit requirements from people who struggle to describe them, design solutions that survive future changes, test functionality they never imagined, manage versions across a growing team, and continuously improve applications while users depend on them every day. The craft lies in balancing these competing demands with judgement rather than speed.',
      'Debugging is a discipline of narrowing possibilities, not a flurry of random edits, because each change you make should test a specific hypothesis about where the fault lives. The fastest engineers write down what they believe, run one experiment, observe the result, and let evidence guide the next step instead of hope.',
      'Architecture decisions are expensive to reverse, which is why experienced developers defer them until real information arrives rather than guessing early. A simple design that fits today\'s needs, with clear boundaries and honest naming, can be extended later, while an elaborate framework chosen before the problem is understood often becomes the constraint you fight for years.',
      'Code review works best when it focuses on the change itself rather than the person who wrote it, because defensive authors stop sharing early drafts. Reviewers who ask questions, suggest experiments, and praise genuinely good ideas create a culture where mistakes surface while they are still cheap to fix.',
      'Technical debt is not a moral failure but a trade that has simply come due, because every shortcut once bought speed for a deadline that mattered. The danger begins when the team keeps borrowing without repaying, until small changes require large efforts and every release carries more risk than the last.',
      'User experience is shaped by the details that users never notice until they disappear, such as sensible defaults, instant feedback, and error messages that explain recovery instead of blame. Programming with that empathy means treating interface copy as part of the code, because a confusing label can cost more than an inefficient algorithm.',
      'Automation pays for itself twice, first by saving the minutes you would spend repeating a task, and then by removing the human errors that repetition inevitably introduces. Teams that automate their builds, tests, and deployments therefore ship more often with greater confidence, because the boring steps no longer depend on anybody remembering to do them.',
      'Learning to read unfamiliar code is a separate skill from writing fresh code, and it deserves deliberate practice, because most professional work begins inside a system someone else designed. Orientation comes first: run the program, trace one request end to end, read the tests, and only then begin to change anything carefully.'
    ]
  },

  code: {
    easy: [
      'const greeting = "Hello, TypeMaster!";',
      'let score = 0; score++;',
      'let total = 10; total = total + 5;',
      'const isReady = true;',
      'let name = "Ada";',
      'const pi = 3.14;',
      'let a = 5, b = 3;',
      'const message = "Well done";',
      'let totalScore = 42; totalScore -= 2;',
      'let active = false; active = true;'
    ],
    medium: [
      'function calculateSpeed(words, minutes) { return Math.round(words / minutes); }',
      'const user = { name: "Student", level: "Beginner", active: true };',
      'const list = [1, 2, 3]; list.push(4);',
      'const label = score >= 50 ? "pass" : "retry";',
      'for (let i = 0; i < 3; i++) { total += i; }',
      'const max = Math.max(a, b, c);',
      'items.sort(function (a, b) { return a - b; });',
      'let text = "hello".toUpperCase();',
      'setTimeout(function () { refresh(); }, 1000);',
      'const hasKey = "name" in object;'
    ],
    hard: [
      'const average = scores.reduce((total, score) => total + score, 0) / scores.length;',
      'async function loadData() { const response = await fetch("/api/data"); return response.json(); }',
      'const grouped = users.reduce((acc, u) => { (acc[u.role] = acc[u.role] || []).push(u); return acc; }, {});',
      'const results = rows.filter((row) => row.active).map((row) => row.name).join(", ");',
      'const unique = [...new Set(items.map((item) => item.id))];',
      'const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };',
      'CREATE INDEX idx_scores_user ON scores(user_id, created_at);',
      '.hud-panel { display: grid; gap: 12px; }'
    ]
  }
};


/* =========================================================
   TYPING TEST ENGINE
========================================================= */

const typingInput = document.getElementById('typingInput');
const textDisplay = document.getElementById('textDisplay');

if (typingInput && textDisplay) {

  const category = document.getElementById('category');
  const difficulty = document.getElementById('difficulty');

  const startBtn = document.getElementById('startBtn');
  const retryBtn = document.getElementById('retryBtn');
  const changeTextBtn = document.getElementById('changeTextBtn');
  const heroStart = document.getElementById('heroStart');

  const timerDisplay = document.getElementById('timer');
  const wpmDisplay = document.getElementById('wpm');
  const cpmDisplay = document.getElementById('cpm');
  const accuracyDisplay = document.getElementById('accuracy');
  const errorsDisplay = document.getElementById('errors');
  const correctDisplay = document.getElementById('correct');
  const wordsDisplay = document.getElementById('words');
  const progressBar = document.querySelector('#testProgress i');
  const paragraphNumber = document.getElementById('paragraphNumber');
  const saveStatus = document.getElementById('saveStatus');

  const customTextBox = document.getElementById('customTextBox');
  const customText = document.getElementById('customText');
  const loadCustomText = document.getElementById('loadCustomText');
  const customTime = document.getElementById('customTime');

  /* --- state --- */
  let currentText = '';
  let selectedTime = 60;
  let timerId = null;
  let started = false;
  let finished = false;
  let startTime = 0;
  let paragraphCount = 1;
  let lastTypedLength = 0;

  /* committed characters from fully completed paragraphs */
  let committedCorrect = 0;
  let committedTyped = 0;
  let totalBackspaces = 0;
  let mistakeMap = {};

  const DIFFICULTY_LABELS = { easy: 'Beginner', medium: 'Intermediate', hard: 'Advanced' };

  /* -------------------------------------------------------
     TEXT SELECTION
     Shuffled-deck ("bag") selection scoped per
     category + difficulty: the whole pool is shuffled once and
     dealt in order, so no paragraph repeats until every text in
     that pool has been shown. A reshuffle never opens with the
     text that was on screen last.
  ------------------------------------------------------- */

  const textDecks = {};

  function shuffleList(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const swap = copy[i];
      copy[i] = copy[j];
      copy[j] = swap;
    }
    return copy;
  }

  function drawFromDeck(key, texts, lastText) {
    let deck = textDecks[key];

    if (!deck || deck.length === 0) {
      deck = shuffleList(texts);
      /* Never start a fresh deck with the text that was just shown. */
      if (deck.length > 1 && deck[0] === lastText) {
        const swapIndex = 1 + Math.floor(Math.random() * (deck.length - 1));
        const swap = deck[0];
        deck[0] = deck[swapIndex];
        deck[swapIndex] = swap;
      }
      textDecks[key] = deck;
    }

    return deck.pop();
  }

  function getRandomText() {
    const selectedCategory = category.value;

    if (selectedCategory === 'custom') {
      const custom = customText.value.trim();
      return custom || 'Paste or type your own text in the box above and press Load Custom Text to begin.';
    }

    const bank = (window.typingTexts && window.typingTexts[selectedCategory]) || window.typingTexts.general;
    const texts = bank[difficulty.value] || bank.medium;
    const next = drawFromDeck(`${selectedCategory}:${difficulty.value}`, texts, currentText);

    /* The deck already guarantees no immediate repeat; keep the old
       fallback for the degenerate case of a single-text pool. */
    if (texts.length > 1 && next === currentText) {
      return texts[(texts.indexOf(next) + 1) % texts.length];
    }
    return next;
  }

  function renderText() {
    currentText = getRandomText();
    textDisplay.innerHTML = '';
    textDisplay.scrollTop = 0;

    const fragment = document.createDocumentFragment();
    [...currentText].forEach((character, index) => {
      const span = document.createElement('span');
      span.textContent = character;
      if (index === 0) span.classList.add('current');
      fragment.appendChild(span);
    });
    textDisplay.appendChild(fragment);

    typingInput.value = '';
    typingInput.disabled = false;
    lastTypedLength = 0;
    updateTextDisplay();
  }

  /* -------------------------------------------------------
     LIVE STATISTICS
     WPM  = correct characters / 5 / elapsed minutes
     CPM  = correct characters / elapsed minutes
     ACC  = correct characters / typed characters x 100
  ------------------------------------------------------- */

  function elapsedSeconds() {
    if (!started) return 0;
    return Math.min(selectedTime, (performance.now() - startTime) / 1000);
  }

  function currentSnapshot() {
    const typed = typingInput.value;
    const chars = textDisplay.querySelectorAll('span');
    let correct = 0;

    chars.forEach((span, index) => {
      if (index < typed.length && typed[index] === currentText[index]) correct++;
    });

    /* characters typed past the end of the passage count as incorrect */
    const extra = Math.max(0, typed.length - currentText.length);

    return {
      typedValue: typed,
      typedNow: typed.length,
      correctNow: correct,
      extra
    };
  }

  function computeStats() {
    const snap = currentSnapshot();
    const typedTotal = committedTyped + snap.typedNow + snap.extra;
    const correctTotal = committedCorrect + snap.correctNow;
    const elapsed = elapsedSeconds();

    /* Report zero speed until a full second has elapsed — dividing by a
       near-zero elapsed time produces absurd WPM spikes at the start. */
    const warm = elapsed >= 1;
    const minutes = elapsed / 60;

    const wpm = warm ? Math.round(correctTotal / 5 / minutes) : 0;
    const cpm = warm ? Math.round(correctTotal / minutes) : 0;
    const accuracy = typedTotal ? Math.round((correctTotal / typedTotal) * 100) : 100;
    const errors = Math.max(0, typedTotal - correctTotal);

    return {
      wpm: Math.max(0, wpm),
      cpm: Math.max(0, cpm),
      accuracy,
      errors,
      correct: correctTotal,
      typed: typedTotal,
      elapsed,
      words: Math.round(correctTotal / 5)
    };
  }

  function updateTextDisplay() {
    const typed = typingInput.value;

    if (typed.length > currentText.length) {
      typingInput.value = typed.slice(0, currentText.length);
    }

    const value = typingInput.value;
    const chars = textDisplay.querySelectorAll('span');
    let newErrors = 0;

    /* count only freshly typed characters as new mistakes */
    if (value.length > lastTypedLength) {
      for (let i = lastTypedLength; i < value.length; i++) {
        const expected = currentText[i];
        const actual = value[i];
        if (expected !== undefined && actual !== expected) {
          newErrors += 1;
          const key = `${expected} → ${actual}`;
          mistakeMap[key] = (mistakeMap[key] || 0) + 1;
        }
      }
    } else if (value.length < lastTypedLength) {
      totalBackspaces += lastTypedLength - value.length;
    }
    lastTypedLength = value.length;

    chars.forEach((span, index) => {
      span.className = '';
      if (index >= value.length) {
        if (index === value.length) span.classList.add('current');
        return;
      }
      if (value[index] === currentText[index]) span.classList.add('correct');
      else span.classList.add('incorrect');
    });

    const stats = computeStats();
    paintStats(stats);

    if (value === currentText && currentText.length > 0) {
      completeParagraph();
    }

    return newErrors;
  }

  function paintStats(stats) {
    wpmDisplay.textContent = String(stats.wpm);
    cpmDisplay.textContent = String(stats.cpm);
    accuracyDisplay.textContent = `${stats.accuracy}%`;
    errorsDisplay.textContent = String(stats.errors);
    correctDisplay.textContent = String(stats.correct);
    wordsDisplay.textContent = String(stats.words);

    const wpmTile = wpmDisplay.closest('.live-stat');
    const accTile = accuracyDisplay.closest('.live-stat');
    const errTile = errorsDisplay.closest('.live-stat');
    if (wpmTile) wpmTile.classList.toggle('hot', stats.wpm >= 60);
    if (accTile) accTile.classList.toggle('hot', stats.accuracy >= 98);
    if (errTile) errTile.classList.toggle('alert', stats.errors > 0);
  }

  /* -------------------------------------------------------
     TIMER (single instance, drift free, starts on first key)
  ------------------------------------------------------- */

  function startTimer() {
    if (timerId || finished) return;
    started = true;
    startTime = performance.now();

    timerId = window.setInterval(() => {
      const elapsed = elapsedSeconds();
      const remaining = Math.max(0, selectedTime - elapsed);

      timerDisplay.textContent = window.TM.fmtClock(remaining);
      if (progressBar) progressBar.style.width = `${Math.min(100, (elapsed / selectedTime) * 100)}%`;
      paintStats(computeStats());

      if (remaining <= 0) finishTest();
    }, 100);
  }

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function resetTimerDisplay() {
    timerDisplay.textContent = window.TM.fmtClock(selectedTime);
    if (progressBar) progressBar.style.width = '0%';
  }

  /* -------------------------------------------------------
     PARAGRAPH FLOW
  ------------------------------------------------------- */

  function completeParagraph() {
    committedTyped += currentText.length;
    committedCorrect += currentText.length;
    paragraphCount += 1;
    if (paragraphNumber) paragraphNumber.textContent = String(paragraphCount);

    renderText();
    typingInput.focus();
    Sound.key();
  }

  /* -------------------------------------------------------
     FINISH + SAVE
  ------------------------------------------------------- */

  function getCoachSuggestion(stats) {
    if (stats.accuracy < 85) {
      return 'Focus on accuracy first. Slow down slightly and press each key with the correct finger.';
    }
    if (stats.wpm < 25) {
      return 'Build rhythm before speed: practise the home row daily to strengthen muscle memory.';
    }
    if (stats.errors > 12) {
      return 'Too many corrections are slowing you down. Try the Finger Trainer before pushing speed.';
    }
    if (stats.wpm >= 60 && stats.accuracy >= 95) {
      return 'Excellent run! Try Advanced difficulty or Code Typing to raise the ceiling further.';
    }
    return 'Solid run. Keep practising daily and raise your rhythm gradually without losing accuracy.';
  }

  function localXP(stats) {
    let xp = 20 + Math.round(stats.wpm / 2);
    if (stats.accuracy >= 95) xp += 20;
    return xp;
  }

  function saveResult(stats) {
    const TM = window.TM;
    const payload = {
      wpm: stats.wpm,
      cpm: stats.cpm,
      accuracy: stats.accuracy,
      correctCharacters: stats.correct,
      incorrectCharacters: stats.errors,
      backspaces: totalBackspaces,
      mistakes: Object.values(mistakeMap).reduce((sum, n) => sum + n, 0),
      duration: Math.max(10, Math.round(stats.elapsed)),
      difficulty: difficulty.value,
      category: category.value,
      paragraphId: `p-${paragraphCount}`,
      clientKey: (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : `ck-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    };

    /* --- guest: local record so nothing is lost --- */
    if (!TM.isSignedIn()) {
      const progress = getProgress();
      const xp = localXP(stats);
      progress.tests.push({
        wpm: stats.wpm,
        cpm: stats.cpm,
        accuracy: stats.accuracy,
        errors: stats.errors,
        correct: stats.correct,
        backspaces: totalBackspaces,
        duration: Math.round(stats.elapsed),
        difficulty: difficulty.value,
        category: category.value,
        date: new Date().toLocaleDateString(),
        timestamp: Date.now()
      });
      progress.tests = progress.tests.slice(-200);
      progress.totalXP += xp;
      updateStreak(progress);
      saveData('typemasterProgress', progress);
      return Promise.resolve({ xp, saved: 'local', streak: progress.streak || 0 });
    }

    /* --- signed in: persistent database record --- */
    return TM.api
      .post('/api/results', payload)
      .then((data) => {
        if (saveStatus) saveStatus.textContent = 'Saved to your account';
        window.TM.renderAuthArea();
        return { xp: data.xp || localXP(stats), saved: 'account', streak: data.streak || 0 };
      })
      .catch((error) => {
        /* queue for retry so the result is never silently lost */
        const queue = getData('tm_pending_results', []);
        queue.push(payload);
        saveData('tm_pending_results', queue.slice(-50));
        if (saveStatus) saveStatus.textContent = 'Queued — will sync automatically';
        console.warn('Result save failed:', error.message);
        return { xp: localXP(stats), saved: 'queued', streak: 0 };
      });
  }

  function updateStreak(progress) {
    const today = new Date().toDateString();
    if (progress.lastPractice === today) return;

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    progress.streak = progress.lastPractice === yesterday.toDateString() ? (progress.streak || 0) + 1 : 1;
    progress.lastPractice = today;
  }

  function finishTest() {
    if (finished || !started) return;

    /* snapshot the stats while the clock state is still valid —
       elapsedSeconds() depends on `started`, so it must be read
       before we flip the flag. */
    const stats = computeStats();

    finished = true;
    started = false;
    stopTimer();

    typingInput.disabled = true;

    if (saveStatus) saveStatus.textContent = 'Saving…';

    saveResult(stats).then((result) => {
      showResult(stats, result);
      updateHeroStats();
      loadDailyChallenge();
    });

    Sound.done();
  }

  function showResult(stats, result) {
    const modal = document.getElementById('resultModal');
    const level = getTypingLevel(stats.wpm);

    document.getElementById('resultWpm').textContent = String(stats.wpm);
    document.getElementById('resultAccuracy').textContent = `${stats.accuracy}%`;
    document.getElementById('resultErrors').textContent = String(stats.errors);
    document.getElementById('resultWords').textContent = String(stats.words);
    document.getElementById('resultXp').textContent = `+${result.xp}`;

    const cpmEl = document.getElementById('resultCpm');
    if (cpmEl) cpmEl.textContent = String(stats.cpm);

    const durEl = document.getElementById('resultDuration');
    if (durEl) durEl.textContent = window.TM.fmtClock(stats.elapsed);

    document.getElementById('typingLevel').textContent = level.name;
    document.getElementById('nextLevelText').textContent = level.next;
    document.getElementById('coachSuggestion').textContent = getCoachSuggestion(stats);

    const levelShort = document.getElementById('resultLevelShort');
    if (levelShort) levelShort.textContent = level.name;

    const streakEl = document.getElementById('resultStreak');
    if (streakEl) streakEl.textContent = `${result.streak || 0}`;

    let title = 'Run Complete';
    if (stats.wpm >= 60) title = 'Blistering Speed!';
    else if (stats.accuracy >= 98) title = 'Precision Locked!';
    else if (stats.wpm >= 40) title = 'Strong Run!';
    document.getElementById('resultTitle').textContent = title;

    document.getElementById('resultMessage').textContent =
      `${DIFFICULTY_LABELS[difficulty.value]} · ${selectedTime}s · ${stats.correct} correct characters.`;

    const topMistakes = Object.entries(mistakeMap).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const mistakeBox = document.getElementById('mistakeAnalysis');

    if (topMistakes.length) {
      mistakeBox.innerHTML = topMistakes
        .map(([mistake, count]) => `<p><strong>${window.TM.escapeHTML(mistake)}</strong> — ${count} time${count === 1 ? '' : 's'}</p>`)
        .join('');
    } else {
      mistakeBox.textContent = 'No recurring mistake pattern detected. Clean run.';
    }

    document.getElementById('speedBar').style.width = `${Math.min(100, stats.wpm)}%`;
    document.getElementById('accuracyBar').style.width = `${stats.accuracy}%`;

    const saveEl = document.getElementById('resultSave');
    if (saveEl) {
      saveEl.textContent =
        result.saved === 'account'
          ? 'Result stored in your account history.'
          : result.saved === 'queued'
            ? 'Offline: result queued and will sync on your next visit.'
            : 'Saved to this device (sign in to sync across devices).';
    }

    modal.classList.remove('hidden');
  }

  /* -------------------------------------------------------
     CONTROLS
  ------------------------------------------------------- */

  function resetTest() {
    stopTimer();

    started = false;
    finished = false;
    paragraphCount = 1;
    committedCorrect = 0;
    committedTyped = 0;
    totalBackspaces = 0;
    mistakeMap = {};

    if (paragraphNumber) paragraphNumber.textContent = '1';
    if (saveStatus) saveStatus.textContent = window.TM.isSignedIn() ? 'Will save to your account' : 'Guest mode — stored on this device';

    paintStats({ wpm: 0, cpm: 0, accuracy: 100, errors: 0, correct: 0, typed: 0, words: 0 });
    resetTimerDisplay();
    renderText();
  }

  function restartTest() {
    resetTest();
    typingInput.focus();
  }

  document.querySelectorAll('.time-btn').forEach((button) => {
    button.addEventListener('click', () => {
      if (started) {
        window.TM.toast('Restart the test to change the duration.', 'info', 2200);
        return;
      }
      document.querySelectorAll('.time-btn').forEach((btn) => btn.classList.remove('active'));
      button.classList.add('active');
      selectedTime = Number(button.dataset.time);
      resetTimerDisplay();
    });
  });

  if (customTime) {
    customTime.addEventListener('change', () => {
      const value = Math.min(600, Math.max(10, Number(customTime.value) || 60));
      customTime.value = String(value);
      if (started) return;
      document.querySelectorAll('.time-btn').forEach((btn) => btn.classList.remove('active'));
      selectedTime = value;
      resetTimerDisplay();
    });
  }

  if (category) {
    category.addEventListener('change', () => {
      customTextBox.classList.toggle('hidden', category.value !== 'custom');
      if (!started) renderText();
      else window.TM.toast('New text applies after you restart.', 'info', 2200);
    });
  }

  if (difficulty) {
    difficulty.addEventListener('change', () => {
      if (!started) renderText();
      else window.TM.toast('Difficulty applies after you restart.', 'info', 2200);
    });
  }

  if (loadCustomText) {
    loadCustomText.addEventListener('click', () => {
      if (!customText.value.trim()) {
        window.TM.toast('Enter some text first.', 'error');
        return;
      }
      restartTest();
      window.TM.toast('Custom text loaded.', 'ok', 2000);
    });
  }

  if (startBtn) startBtn.addEventListener('click', () => {
    typingInput.focus();
    if (!started && !finished) window.TM.toast('Start typing — the clock begins on your first key.', 'info', 2400);
  });

  if (retryBtn) retryBtn.addEventListener('click', restartTest);

  if (changeTextBtn) {
    changeTextBtn.addEventListener('click', () => {
      if (finished) return restartTest();
      renderText();
      if (!started) typingInput.focus();
    });
  }

  const focusModeBtn = document.getElementById('focusModeBtn');
  if (focusModeBtn) {
    focusModeBtn.addEventListener('click', () => {
      document.body.classList.toggle('focus-mode');
      const active = document.body.classList.contains('focus-mode');
      focusModeBtn.textContent = active ? '✕ Exit Focus' : '⛶ Focus Mode';
      if (active) typingInput.focus();
    });
  }

  /* -------------------------------------------------------
     INPUT HANDLING
  ------------------------------------------------------- */

  typingInput.addEventListener('paste', (event) => {
    event.preventDefault();
    window.TM.toast('Pasting is disabled during a typing test.', 'error', 2400);
  });

  typingInput.addEventListener('input', () => {
    if (finished) {
      typingInput.value = '';
      return;
    }

    if (!started && typingInput.value.length > 0) {
      startTimer();
    }

    const hadKey = typingInput.value.length > 0;
    const newErrors = updateTextDisplay();

    if (hadKey && newErrors > 0) Sound.error();
    else if (hadKey) Sound.key();
  });

  typingInput.addEventListener('blur', () => {
    if (started && !finished) {
      const status = document.getElementById('saveStatus');
      if (status) status.textContent = 'Paused — click the box to keep typing';
    }
  });

  typingInput.addEventListener('focus', () => {
    const status = document.getElementById('saveStatus');
    if (status && !finished) {
      status.textContent = window.TM.isSignedIn() ? 'Will save to your account' : 'Guest mode — stored on this device';
    }
  });

  if (heroStart) {
    heroStart.addEventListener('click', () => {
      document.getElementById('typingSection').scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => typingInput.focus(), 550);
    });
  }

  const resultRetry = document.getElementById('resultRetry');
  if (resultRetry) {
    resultRetry.addEventListener('click', () => {
      document.getElementById('resultModal').classList.add('hidden');
      restartTest();
    });
  }

  const closeResult = document.getElementById('closeResult');
  if (closeResult) {
    closeResult.addEventListener('click', () => {
      document.getElementById('resultModal').classList.add('hidden');
    });
  }

  /* -------------------------------------------------------
     KEYBOARD SHORTCUTS
  ------------------------------------------------------- */

  document.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();

    if (key === 'r') {
      event.preventDefault();
      restartTest();
      window.TM.toast('Test restarted.', 'info', 1600);
    } else if (key === 'n') {
      event.preventDefault();
      if (finished) restartTest();
      else renderText();
      typingInput.focus();
    } else if (key === 'f') {
      event.preventDefault();
      if (focusModeBtn) focusModeBtn.click();
    }
  });

  /* -------------------------------------------------------
     INIT
  ------------------------------------------------------- */

  resetTest();
  updateHeroStats();
  loadDailyChallenge();
}


/* =========================================================
   SHORTCUT QUIZ
========================================================= */

const shortcutQuestions = [
  /* ---------------- WINDOWS ---------------- */
  { category: 'windows', question: 'Which shortcut opens File Explorer?', options: ['Win + E', 'Ctrl + E', 'Alt + E', 'Win + F'], answer: 0 },
  { category: 'windows', question: 'Which shortcut locks your Windows computer?', options: ['Win + L', 'Ctrl + L', 'Alt + L', 'Win + K'], answer: 0 },
  { category: 'windows', question: 'Which shortcut opens Task Manager directly?', options: ['Ctrl + Shift + Esc', 'Ctrl + Alt + T', 'Alt + F4', 'Win + Esc'], answer: 0 },
  { category: 'windows', question: 'Which shortcut takes you to the desktop?', options: ['Win + D', 'Win + E', 'Win + Tab', 'Ctrl + D'], answer: 0 },
  { category: 'windows', question: 'Which shortcut switches between open windows?', options: ['Alt + Tab', 'Ctrl + Tab', 'Win + Tab', 'Alt + Shift'], answer: 0 },
  { category: 'windows', question: 'Which shortcut closes the active window?', options: ['Alt + F4', 'Ctrl + F4', 'Win + Q', 'Alt + F9'], answer: 0 },
  { category: 'windows', question: 'Which shortcut opens the Settings app in Windows 10 and 11?', options: ['Win + I', 'Win + S', 'Win + P', 'Ctrl + I'], answer: 0 },
  { category: 'windows', question: 'Which shortcut opens the Run dialog box?', options: ['Win + R', 'Win + F', 'Alt + R', 'Ctrl + R'], answer: 0 },
  { category: 'windows', question: 'Which shortcut saves a screenshot of the whole screen as a file?', options: ['Win + PrtScn', 'Alt + PrtScn', 'Ctrl + PrtScn', 'Win + Shift + M'], answer: 0 },
  { category: 'windows', question: 'Which shortcut creates a new virtual desktop?', options: ['Win + Ctrl + D', 'Win + Tab', 'Ctrl + Win + L', 'Alt + Ctrl + D'], answer: 0 },
  { category: 'windows', question: 'Which shortcut opens screen snip mode for capturing part of the screen?', options: ['Win + Shift + S', 'Win + S', 'Ctrl + Shift + S', 'Alt + Shift + S'], answer: 0 },
  { category: 'windows', question: 'Which shortcut switches between installed keyboard input methods?', options: ['Win + Space', 'Ctrl + Space', 'Alt + Tab', 'Win + Tab'], answer: 0 },

  /* ---------------- BROWSER ---------------- */
  { category: 'browser', question: 'Which shortcut opens a new browser tab?', options: ['Ctrl + T', 'Ctrl + N', 'Ctrl + Shift + T', 'Ctrl + Tab'], answer: 0 },
  { category: 'browser', question: 'Which shortcut restores the last closed tab?', options: ['Ctrl + Shift + T', 'Ctrl + Alt + T', 'Ctrl + R', 'Ctrl + Shift + R'], answer: 0 },
  { category: 'browser', question: 'Which shortcut focuses the address bar?', options: ['Ctrl + L', 'Ctrl + A', 'Ctrl + B', 'Ctrl + D'], answer: 0 },
  { category: 'browser', question: 'Which shortcut refreshes the current web page?', options: ['Ctrl + R', 'Ctrl + T', 'Ctrl + W', 'Ctrl + Shift + R'], answer: 0 },
  { category: 'browser', question: 'Which shortcut closes the current browser tab?', options: ['Ctrl + W', 'Ctrl + Q', 'Ctrl + F4', 'Alt + F4'], answer: 0 },
  { category: 'browser', question: 'Which shortcut opens a new browser window?', options: ['Ctrl + N', 'Ctrl + M', 'Ctrl + Shift + N', 'Alt + N'], answer: 0 },
  { category: 'browser', question: 'Which shortcut opens an incognito window in Chrome and Edge?', options: ['Ctrl + Shift + N', 'Ctrl + N', 'Ctrl + Shift + P', 'Alt + Shift + N'], answer: 0 },
  { category: 'browser', question: 'Which shortcut opens the browsing history page?', options: ['Ctrl + H', 'Ctrl + J', 'Ctrl + G', 'Ctrl + K'], answer: 0 },
  { category: 'browser', question: 'Which shortcut opens the downloads page?', options: ['Ctrl + J', 'Ctrl + D', 'Ctrl + Shift + J', 'Ctrl + L'], answer: 0 },
  { category: 'browser', question: 'Which shortcut bookmarks the current page?', options: ['Ctrl + D', 'Ctrl + B', 'Ctrl + Shift + D', 'Ctrl + S'], answer: 0 },
  { category: 'browser', question: 'Which shortcut searches for text on the current page?', options: ['Ctrl + F', 'Ctrl + G', 'Ctrl + S', 'Ctrl + H'], answer: 0 },
  { category: 'browser', question: 'Which shortcut moves to the next open tab?', options: ['Ctrl + Tab', 'Ctrl + Shift + Tab', 'Alt + Tab', 'Ctrl + N'], answer: 0 },

  /* ---------------- OFFICE ---------------- */
  { category: 'office', question: 'Which shortcut makes selected text bold?', options: ['Ctrl + B', 'Ctrl + M', 'Ctrl + Shift + B', 'Alt + B'], answer: 0 },
  { category: 'office', question: 'Which shortcut saves the current document?', options: ['Ctrl + S', 'Ctrl + Shift + S', 'Alt + S', 'Ctrl + D'], answer: 0 },
  { category: 'office', question: 'Which shortcut selects all content?', options: ['Ctrl + A', 'Ctrl + S', 'Ctrl + E', 'Ctrl + X'], answer: 0 },
  { category: 'office', question: 'Which shortcut pastes copied content?', options: ['Ctrl + V', 'Ctrl + P', 'Ctrl + X', 'Ctrl + Shift + V'], answer: 0 },
  { category: 'office', question: 'Which shortcut makes selected text italic?', options: ['Ctrl + I', 'Ctrl + T', 'Ctrl + U', 'Ctrl + K'], answer: 0 },
  { category: 'office', question: 'Which shortcut underlines selected text?', options: ['Ctrl + U', 'Ctrl + L', 'Ctrl + D', 'Ctrl + Shift + U'], answer: 0 },
  { category: 'office', question: 'Which shortcut cuts the selected content?', options: ['Ctrl + X', 'Ctrl + C', 'Ctrl + V', 'Ctrl + Shift + X'], answer: 0 },
  { category: 'office', question: 'Which shortcut copies the selected content?', options: ['Ctrl + C', 'Ctrl + V', 'Ctrl + X', 'Ctrl + A'], answer: 0 },
  { category: 'office', question: 'Which shortcut undoes the last action?', options: ['Ctrl + Z', 'Ctrl + Y', 'Ctrl + R', 'Ctrl + X'], answer: 0 },
  { category: 'office', question: 'In Microsoft Word, which shortcut redoes the action you just undid?', options: ['Ctrl + Y', 'Ctrl + Z', 'Ctrl + Shift + Y', 'Ctrl + R'], answer: 0 },
  { category: 'office', question: 'Which shortcut inserts a hyperlink in Word and Google Docs?', options: ['Ctrl + K', 'Ctrl + L', 'Ctrl + H', 'Ctrl + I'], answer: 0 },
  { category: 'office', question: 'Which shortcut opens the print dialog?', options: ['Ctrl + P', 'Ctrl + Q', 'Ctrl + Shift + P', 'Alt + P'], answer: 0 },

  /* ---------------- DEVELOPER ---------------- */
  { category: 'developer', question: 'Which shortcut usually opens the command palette in VS Code?', options: ['Ctrl + Shift + P', 'Ctrl + P', 'Ctrl + Shift + C', 'Ctrl + Alt + P'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut opens the integrated terminal?', options: ['Ctrl + `', 'Ctrl + T', 'Ctrl + Shift + T', 'Alt + `'], answer: 0 },
  { category: 'developer', question: 'Which shortcut is commonly used to format a document in VS Code?', options: ['Shift + Alt + F', 'Ctrl + Alt + F', 'Shift + Ctrl + P', 'Alt + Shift + D'], answer: 0 },
  { category: 'developer', question: 'Which shortcut searches for files in VS Code?', options: ['Ctrl + P', 'Ctrl + F', 'Ctrl + Shift + F', 'Alt + P'], answer: 0 },
  { category: 'developer', question: 'Which shortcut comments or uncomments a line in many code editors?', options: ['Ctrl + /', 'Ctrl + C', 'Ctrl + Shift + /', 'Alt + /'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut shows or hides the sidebar?', options: ['Ctrl + B', 'Ctrl + S', 'Ctrl + E', 'Ctrl + Shift + B'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut finds text inside the current file?', options: ['Ctrl + F', 'Ctrl + H', 'Ctrl + G', 'Ctrl + S'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut replaces text inside the current file?', options: ['Ctrl + H', 'Ctrl + F', 'Ctrl + R', 'Ctrl + Shift + H'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut jumps to a specific line number?', options: ['Ctrl + G', 'Ctrl + L', 'Alt + G', 'Ctrl + Shift + G'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut duplicates the current line below?', options: ['Shift + Alt + Down', 'Ctrl + D', 'Alt + Down', 'Ctrl + Shift + K'], answer: 0 },
  { category: 'developer', question: 'Which VS Code shortcut deletes the current line?', options: ['Ctrl + Shift + K', 'Ctrl + K', 'Shift + Delete', 'Ctrl + Shift + D'], answer: 0 },
  { category: 'developer', question: 'Which shortcut starts debugging in VS Code?', options: ['F5', 'F6', 'Ctrl + F5', 'Shift + F5'], answer: 0 }
];

const quizSetup = document.getElementById('quizSetup');

if (quizSetup) {

  const quizBox = document.getElementById('quizBox');
  const quizReward = document.getElementById('quizReward');
  const startQuizBtn = document.getElementById('startQuizBtn');
  const questionCount = document.getElementById('questionCount');
  const quizQuestion = document.getElementById('quizQuestion');
  const quizOptions = document.getElementById('quizOptions');
  const quizScore = document.getElementById('quizScore');
  const quizProgress = document.getElementById('quizProgress');

  let selectedQuizCategory = 'mixed';
  let quizQuestions = [];
  let currentQuestion = 0;
  let score = 0;

  function shuffle(array) {
    const copy = [...array];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const swap = copy[i];
      copy[i] = copy[j];
      copy[j] = swap;
    }
    return copy;
  }

  /* One shuffled deck per category (mixed uses the whole pool) so a
     full pass of the pool is dealt before any question repeats. */
  const quizDecks = {};

  function drawQuizQuestions(categoryKey, pool, count) {
    const wanted = Math.min(count, pool.length);
    let deck = quizDecks[categoryKey] || [];
    const picked = [];

    while (picked.length < wanted) {
      if (deck.length === 0) deck = shuffle(pool); /* deck exhausted: reshuffle */
      const candidate = deck.pop();
      if (picked.indexOf(candidate) !== -1) continue; /* no repeats within a run */
      picked.push(candidate);
    }

    quizDecks[categoryKey] = deck;
    return picked;
  }

  document.querySelectorAll('.quiz-category').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.quiz-category').forEach((btn) => btn.classList.remove('active'));
      button.classList.add('active');
      selectedQuizCategory = button.dataset.quiz;
    });
  });

  function startQuiz() {
    const pool = selectedQuizCategory === 'mixed'
      ? shortcutQuestions
      : shortcutQuestions.filter((q) => q.category === selectedQuizCategory);

    quizQuestions = drawQuizQuestions(selectedQuizCategory, pool, 10);
    currentQuestion = 0;
    score = 0;

    quizSetup.classList.add('hidden');
    quizReward.classList.add('hidden');
    quizBox.classList.remove('hidden');
    renderQuestion();
  }

  function renderQuestion() {
    const question = quizQuestions[currentQuestion];

    /* Shuffle the four options so the correct answer is not always
       the first button, and remember where it ended up. */
    const order = shuffle(question.options.map((_, index) => index));
    question.displayOptions = order.map((index) => question.options[index]);
    question.displayAnswer = order.indexOf(question.answer);

    questionCount.textContent = `Question ${currentQuestion + 1} / ${quizQuestions.length}`;
    quizScore.textContent = `Score: ${score}`;
    quizQuestion.textContent = question.question;
    quizProgress.style.width = `${(currentQuestion / quizQuestions.length) * 100}%`;

    quizOptions.innerHTML = '';
    question.displayOptions.forEach((option, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiz-option';
      button.textContent = option;
      button.addEventListener('click', () => selectAnswer(index));
      quizOptions.appendChild(button);
    });
  }

  function selectAnswer(selected) {
    const question = quizQuestions[currentQuestion];
    const correctIndex = typeof question.displayAnswer === 'number' ? question.displayAnswer : question.answer;
    const buttons = quizOptions.querySelectorAll('.quiz-option');
    buttons.forEach((button) => { button.disabled = true; });

    if (selected === correctIndex) {
      score += 1;
      buttons[selected].classList.add('correct-option');
    } else {
      buttons[selected].classList.add('wrong-option');
      buttons[correctIndex].classList.add('correct-option');
    }

    setTimeout(() => {
      currentQuestion += 1;
      if (currentQuestion < quizQuestions.length) renderQuestion();
      else finishQuiz();
    }, 750);
  }

  function finishQuiz() {
    quizBox.classList.add('hidden');
    quizReward.classList.remove('hidden');

    const percent = Math.round((score / quizQuestions.length) * 100);
    let title = 'Keep Practising!';
    if (percent >= 90) title = 'Shortcut Ninja! 🥷';
    else if (percent >= 70) title = 'Excellent Work! 🔥';
    else if (percent >= 50) title = 'Good Progress! 👏';

    const xp = score * 10;

    document.getElementById('rewardTitle').textContent = title;
    document.getElementById('rewardText').textContent =
      `You answered ${score} out of ${quizQuestions.length} questions correctly (${percent}%).`;
    document.getElementById('finalQuizScore').textContent = `${score} / ${quizQuestions.length}`;
    document.getElementById('quizXp').textContent = `+${xp} XP`;

    const progress = getProgress();
    progress.totalXP = (progress.totalXP || 0) + xp;
    progress.quizScores.push({ score, date: new Date().toLocaleDateString() });
    saveData('typemasterProgress', progress);

    /* Persist for signed-in accounts so achievements travel with them. */
    if (window.TM.isSignedIn()) {
      window.TM.api.post('/api/quiz', { score, total: quizQuestions.length })
        .then(() => window.TM.renderAuthArea())
        .catch((error) => console.warn('Quiz save failed:', error.message));
    }
  }

  startQuizBtn.addEventListener('click', startQuiz);

  document.getElementById('restartQuizBtn').addEventListener('click', () => {
    quizReward.classList.add('hidden');
    quizBox.classList.add('hidden');
    quizSetup.classList.remove('hidden');
  });
}


/* =========================================================
   TYPING TRAINER (tips.html)
========================================================= */

const fingerPractice = document.getElementById('fingerPractice');

if (fingerPractice) {

  const trainerLessons = {
    home: {
      level: 1,
      title: 'Home Row Practice',
      description: 'Use your correct fingers for A S D F J K L ;',
      keys: ['A', 'S', 'D', 'F', 'J', 'K', 'L', ';'],
      fingers: { A: 'left little finger', S: 'left ring finger', D: 'left middle finger', F: 'left index finger', J: 'right index finger', K: 'right middle finger', L: 'right ring finger', ';': 'right little finger' }
    },
    top: {
      level: 2,
      title: 'Top Row Practice',
      description: 'Practice Q W E R T Y U I O P',
      keys: ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
      fingers: { Q: 'left little finger', W: 'left ring finger', E: 'left middle finger', R: 'left index finger', T: 'left index finger', Y: 'right index finger', U: 'right index finger', I: 'right middle finger', O: 'right ring finger', P: 'right little finger' }
    },
    bottom: {
      level: 3,
      title: 'Bottom Row Practice',
      description: 'Practice Z X C V B N M',
      keys: ['Z', 'X', 'C', 'V', 'B', 'N', 'M'],
      fingers: { Z: 'left little finger', X: 'left ring finger', C: 'left middle finger', V: 'left index finger', B: 'left index finger', N: 'right index finger', M: 'right index finger' }
    },
    speed: {
      level: 4,
      title: 'Speed Challenge',
      description: 'Press random keys as quickly and accurately as possible.',
      keys: 'ASDFGHJKLQWERTYUIOPZXCVBNM'.split(''),
      fingers: {}
    }
  };

  const $ = (id) => document.getElementById(id);
  const lessonTitle = $('lessonTitle');
  const selectedLevel = $('selectedLevel');
  const targetKey = $('targetKey');
  const fingerHint = $('fingerHint');
  const progressText = $('keyProgressText');
  const progressBarEl = $('keyProgressBar');
  const message = $('keyTestMessage');
  const startBtn = $('startKeyTest');
  const restartBtn = $('restartKeyTest');

  const ready = [lessonTitle, selectedLevel, targetKey, fingerHint, progressText, progressBarEl, message, startBtn, restartBtn].every(Boolean);

  if (ready) {
    let active = 'home';
    let sequence = [];
    let index = 0;
    let correct = 0;
    let mistakes = 0;
    let running = false;

    function updateProgress() {
      const total = sequence.length || 10;
      progressText.textContent = `${index} / ${total}`;
      progressBarEl.style.width = `${(index / total) * 100}%`;
    }

    function showNext() {
      if (index >= sequence.length) {
        running = false;
        targetKey.textContent = '🎉';
        fingerHint.textContent = 'Excellent! You completed this lesson.';
        message.textContent = `Lesson complete — ${correct} correct presses, ${mistakes} mistake${mistakes === 1 ? '' : 's'}.`;
        progressText.textContent = `${sequence.length} / ${sequence.length}`;
        progressBarEl.style.width = '100%';
        startBtn.textContent = '▶ Start Again';
        return;
      }

      const key = sequence[index];
      targetKey.textContent = key;
      const finger = trainerLessons[active].fingers[key];
      fingerHint.textContent = finger ? `Use your ${finger}` : 'Use the correct finger for this key';
      updateProgress();
    }

    function resetTest() {
      running = false;
      sequence = [];
      index = 0;
      correct = 0;
      mistakes = 0;
      targetKey.textContent = trainerLessons[active].keys[0];
      fingerHint.textContent = 'Press Start Test to begin.';
      message.textContent = 'Ready to practise. Press Start Test.';
      startBtn.textContent = '▶ Start Test';
      updateProgress();
    }

    function chooseLesson(name) {
      if (!trainerLessons[name]) return;
      active = name;
      lessonTitle.textContent = trainerLessons[name].title;
      selectedLevel.textContent = String(trainerLessons[name].level);
      fingerPractice.querySelectorAll('.lesson-card').forEach((card) => {
        card.classList.toggle('active', card.dataset.level === name);
      });
      resetTest();
    }

    function startTest() {
      const keys = trainerLessons[active].keys;
      sequence = Array.from({ length: 10 }, () => keys[Math.floor(Math.random() * keys.length)]);
      index = 0;
      correct = 0;
      mistakes = 0;
      running = true;
      startBtn.textContent = '⌨ Test Running…';
      message.textContent = 'Press the highlighted key on your physical keyboard.';
      showNext();
    }

    fingerPractice.querySelectorAll('.lesson-card').forEach((card) => {
      card.addEventListener('click', () => chooseLesson(card.dataset.level));
    });

    startBtn.addEventListener('click', () => { if (!running) startTest(); });
    restartBtn.addEventListener('click', resetTest);

    document.addEventListener('keydown', (event) => {
      if (!running || event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1) return;
      if (event.target && /INPUT|TEXTAREA/.test(event.target.tagName)) return;

      event.preventDefault();
      const expected = sequence[index];

      if (event.key.toUpperCase() === expected.toUpperCase()) {
        correct += 1;
        index += 1;
        targetKey.classList.add('pressed');
        setTimeout(() => targetKey.classList.remove('pressed'), 130);
        showNext();
      } else {
        mistakes += 1;
        message.textContent = `Not quite — press ${expected} with your ${trainerLessons[active].fingers[expected] || 'correct finger'}.`;
        Sound.error();
      }
    });

    chooseLesson('home');
  }
}


/* =========================================================
   GLOBAL: escape closes modals + boot shared chrome
========================================================= */

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    document.querySelectorAll('.modal').forEach((modal) => modal.classList.add('hidden'));
  }
});

window.TM.init().then(() => {
  updateHeroStats();
});
