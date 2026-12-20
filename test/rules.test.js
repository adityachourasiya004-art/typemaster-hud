'use strict';

/* =========================================================
   FIRESTORE SECURITY RULES TESTS
   ---------------------------------------------------------
   Run with:
     npm run test:rules

   which wraps this file in `firebase emulators:exec`, so the
   Firestore emulator is started, the rules from firestore.rules
   are loaded, and every assertion below is evaluated against
   them exactly as the browser would be.
========================================================= */

const fs = require('fs');
const path = require('path');
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require('@firebase/rules-unit-testing');

let passed = 0;
let failed = 0;
const failures = [];

async function allows(name, promise) {
  try {
    await assertSucceeds(promise);
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failed += 1;
    failures.push(`${name} :: ${error.message}`);
    console.log(`  FAIL  ${name} :: ${error.message}`);
  }
}

async function denies(name, promise) {
  try {
    await assertFails(promise);
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failed += 1;
    failures.push(`${name} :: expected denial, but it succeeded`);
    console.log(`  FAIL  ${name} :: expected denial, but it succeeded`);
  }
}

function baseUser(overrides) {
  return Object.assign(
    {
      name: 'Test Operator',
      email: 'operator@example.com',
      role: 'user',
      status: 'active',
      provider: 'password',
      photoURL: null,
      xp: 0,
      quizBest: 0,
      createdAt: '2026-12-01T00:00:00.000Z',
      lastActivity: '2026-12-08T00:00:00.000Z',
      stats: {
        totalTests: 4,
        bestWpm: 92,
        averageWpm: 61.5,
        averageAccuracy: 97.4,
        totalPracticeSeconds: 180,
        sumWpm: 246,
        sumAccuracy: 389.6,
        streak: 3,
        lastTestDate: '2026-12-08',
        best: { wpm: 92, accuracy: 99.1, createdAt: '2026-12-07T10:00:00.000Z' },
        baselineAvg: null,
        byDifficulty: {
          easy: { tests: 1, bestWpm: 70, sumWpm: 70, sumAccuracy: 99 },
          medium: { tests: 2, bestWpm: 92, sumWpm: 152, sumAccuracy: 194 },
          hard: { tests: 1, bestWpm: 24, sumWpm: 24, sumAccuracy: 96.6 }
        }
      }
    },
    overrides || {}
  );
}

function baseResult(overrides) {
  return Object.assign(
    {
      user_id: 'alice',
      wpm: 62,
      cpm: 310,
      accuracy: 97.5,
      correct_characters: 465,
      incorrect_characters: 12,
      backspaces: 20,
      mistakes: 12,
      duration: 30,
      difficulty: 'medium',
      category: 'general',
      paragraph_id: 'p-1',
      source: 'live',
      client_key: 'ck-0001',
      created_at: '2026-12-08T04:00:00.000Z'
    },
    overrides || {}
  );
}

function baseEntry(overrides) {
  return Object.assign(
    {
      name: 'Test Operator',
      bestWpm: 92,
      averageWpm: 61.5,
      averageAccuracy: 97.4,
      totalTests: 4,
      practiceSeconds: 180,
      xp: 320,
      updatedAt: '2026-12-08T04:00:00.000Z'
    },
    overrides || {}
  );
}

(async () => {
  const env = await initializeTestEnvironment({
    projectId: 'demo-typemaster',
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 8080
    }
  });

  await env.clearFirestore();

  /* Seed fixtures with rules disabled. */
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.collection('users').doc('alice').set(baseUser({ email: 'alice@example.com' }));
    await db.collection('users').doc('bob').set(
      baseUser({ email: 'bob@example.com', name: 'Bob Operator' })
    );
    await db.collection('users').doc('root').set(
      baseUser({ email: 'root@example.com', name: 'Root Admin', role: 'admin' })
    );
    await db.collection('users').doc('banned').set(
      baseUser({ email: 'banned@example.com', name: 'Banned User', status: 'suspended' })
    );
    await db.collection('settings').doc('site').set({
      registrationEnabled: true,
      leaderboardEnabled: true,
      siteNotice: ''
    });
  });

  const alice = env.authenticatedContext('alice').firestore();
  const bob = env.authenticatedContext('bob').firestore();
  const root = env.authenticatedContext('root').firestore();
  const banned = env.authenticatedContext('banned').firestore();
  const anon = env.unauthenticatedContext().firestore();

  console.log('\n--- users: read access ---');
  await allows('owner can read own user document',
    alice.collection('users').doc('alice').get());
  await denies('signed-out visitor cannot read a user document',
    anon.collection('users').doc('alice').get());
  await denies('another user cannot read someone else\'s document',
    bob.collection('users').doc('alice').get());
  await allows('admin can read any user document',
    root.collection('users').doc('alice').get());

  console.log('\n--- users: creation and privilege escalation ---');
  await allows('a brand-new user can create their own document',
    env.authenticatedContext('newuser').firestore()
      .collection('users').doc('newuser').set(baseUser({ email: 'new@example.com' })));
  await denies('a user cannot create a document for someone else',
    alice.collection('users').doc('victim').set(baseUser({ email: 'victim@example.com' })));
  await denies('a user cannot create their own document as an admin',
    alice.collection('users').doc('sneaky').set(
      baseUser({ email: 'sneaky@example.com', role: 'admin' })
    ));
  await denies('a user cannot create their own document as suspended',
    alice.collection('users').doc('sneaky2').set(
      baseUser({ email: 'sneaky2@example.com', status: 'suspended' })
    ));
  const noRole = baseUser({ email: 'sneaky3@example.com' });
  delete noRole.role;
  await denies('a document with no role field is rejected',
    alice.collection('users').doc('sneaky3').set(noRole));
  await denies('a signed-out visitor cannot create any user document',
    anon.collection('users').doc('anon1').set(baseUser({ email: 'anon1@example.com' })));

  console.log('\n--- users: self-service updates ---');
  await allows('owner can rename themselves',
    alice.collection('users').doc('alice').update({ name: 'Renamed Operator' }));
  await allows('owner can advance their own progress counters',
    alice.collection('users').doc('alice').update({
      xp: 400,
      lastActivity: '2026-12-08T06:00:00.000Z',
      stats: Object.assign({}, baseUser().stats, { totalTests: 5, bestWpm: 95 })
    }));
  await denies('owner cannot promote themselves to admin',
    alice.collection('users').doc('alice').update({ role: 'admin' }));
  await denies('owner cannot suspend themselves',
    alice.collection('users').doc('alice').update({ status: 'suspended' }));
  await denies('owner cannot re-key their account to another email',
    alice.collection('users').doc('alice').update({ email: 'stolen@example.com' }));
  await denies('owner cannot back-date their join date',
    alice.collection('users').doc('alice').update({ createdAt: '2020-01-01T00:00:00.000Z' }));
  await denies('owner cannot claim an absurd XP total',
    alice.collection('users').doc('alice').update({ xp: 999999999999 }));

  console.log('\n--- users: administrator actions ---');
  await allows('admin can suspend another account',
    root.collection('users').doc('bob').update({ status: 'suspended' }));
  await allows('admin can promote another account',
    root.collection('users').doc('bob').update({ role: 'admin' }));
  await denies('a non-admin cannot change another account',
    alice.collection('users').doc('bob').update({ status: 'suspended' }));

  /* Restore bob so later tests see a normal account. */
  await env.withSecurityRulesDisabled(async (context) => {
    await context.firestore().collection('users').doc('bob').set(
      baseUser({ email: 'bob@example.com', name: 'Bob Operator' }),
      { merge: true }
    );
  });

  console.log('\n--- results: reading ---');
  await allows('owner can read their own result list',
    alice.collection('users').doc('alice').collection('results').limit(5).get());
  await denies('signed-out visitor cannot read results',
    anon.collection('users').doc('alice').collection('results').limit(5).get());
  await denies('another user cannot read someone else\'s results',
    bob.collection('users').doc('alice').collection('results').limit(5).get());
  await allows('admin can read any user\'s results',
    root.collection('users').doc('alice').collection('results').limit(5).get());

  console.log('\n--- results: writing ---');
  await allows('owner can record a valid result',
    alice.collection('users').doc('alice').collection('results').add(baseResult()));
  await allows('owner can record a legacy migrated result',
    alice.collection('users').doc('alice').collection('results').add(
      baseResult({ source: 'legacy', client_key: 'legacy:alice:1700000000000:70' })
    ));
  await denies('a user cannot record a result on another account',
    alice.collection('users').doc('bob').collection('results').add(baseResult({ user_id: 'bob' })));
  await denies('a result with a >1000 WPM claim is rejected',
    alice.collection('users').doc('alice').collection('results').add(baseResult({ wpm: 5000 })));
  await denies('a result with accuracy over 100 is rejected',
    alice.collection('users').doc('alice').collection('results').add(baseResult({ accuracy: 140 })));
  await denies('a result with an unknown difficulty is rejected',
    alice.collection('users').doc('alice').collection('results').add(
      baseResult({ difficulty: 'nightmare' })
    ));
  await denies('a result shorter than 10 seconds is rejected',
    alice.collection('users').doc('alice').collection('results').add(
      baseResult({ duration: 3 })
    ));
  await denies('a suspended account cannot record results',
    banned.collection('users').doc('banned').collection('results').add(baseResult()));
  await denies('a signed-out visitor cannot record results',
    anon.collection('users').doc('alice').collection('results').add(baseResult()));

  console.log('\n--- results: immutability ---');
  let aliceResultId = null;
  await env.withSecurityRulesDisabled(async (context) => {
    const snap = await context.firestore()
      .collection('users').doc('alice').collection('results').limit(1).get();
    aliceResultId = snap.docs[0].id;
  });
  await denies('a stored result can never be edited',
    alice.collection('users').doc('alice').collection('results').doc(aliceResultId)
      .update({ wpm: 999 }));
  await allows('an owner may delete their own result',
    alice.collection('users').doc('alice').collection('results').doc(aliceResultId).delete());

  console.log('\n--- results: collection-group reads (admin analytics) ---');
  await allows('admin can run a collection-group query over all results',
    root.collectionGroup('results').limit(20).get());
  await denies('a normal user cannot run a collection-group query',
    alice.collectionGroup('results').limit(20).get());
  await denies('a signed-out visitor cannot run a collection-group query',
    anon.collectionGroup('results').limit(20).get());

  console.log('\n--- leaderboard ---');
  await allows('the leaderboard is publicly readable',
    anon.collection('leaderboard').limit(10).get());
  await allows('a user can publish their own leaderboard entry',
    alice.collection('leaderboard').doc('alice').set(baseEntry()));
  await denies('a user cannot publish an entry for someone else',
    alice.collection('leaderboard').doc('bob').set(baseEntry()));
  await denies('a fabricated accuracy above 100 is rejected',
    alice.collection('leaderboard').doc('alice').set(baseEntry({ averageAccuracy: 400 })));
  await denies('a fabricated WPM above 1000 is rejected',
    alice.collection('leaderboard').doc('alice').set(baseEntry({ bestWpm: 9000 })));
  await denies('a suspended account cannot appear on the board',
    banned.collection('leaderboard').doc('banned').set(baseEntry()));
  await denies('a signed-out visitor cannot write the board',
    anon.collection('leaderboard').doc('mallory').set(baseEntry()));

  console.log('\n--- settings ---');
  await allows('site settings are publicly readable',
    anon.collection('settings').doc('site').get());
  await allows('admin can change site settings',
    root.collection('settings').doc('site').update({ leaderboardEnabled: false }));
  await denies('a normal user cannot change site settings',
    alice.collection('settings').doc('site').update({ leaderboardEnabled: false }));
  await denies('a signed-out visitor cannot change site settings',
    anon.collection('settings').doc('site').update({ registrationEnabled: false }));
  await env.withSecurityRulesDisabled(async (context) => {
    await context.firestore().collection('settings').doc('site').set({
      registrationEnabled: true,
      leaderboardEnabled: true,
      siteNotice: ''
    });
  });

  console.log('\n--- account deletion ---');
  await denies('a normal user cannot delete another account',
    alice.collection('users').doc('bob').delete());
  await denies('a signed-out visitor cannot delete an account',
    anon.collection('users').doc('alice').delete());
  await allows('admin can delete another account',
    root.collection('users').doc('banned').delete());

  console.log('\n--- everything else stays closed ---');
  await denies('unrelated collections are unreadable',
    anon.collection('secrets').doc('key').get());
  await denies('unrelated collections are unwritable',
    alice.collection('secrets').doc('key').set({ value: 1 }));
  await denies('nested private paths are closed',
    anon.doc('private/anything').get());

  await env.cleanup();

  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  if (failed) {
    console.log('\nFailures:');
    failures.forEach((f) => console.log(`  - ${f}`));
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error('Test harness error:', error);
  process.exitCode = 1;
});
