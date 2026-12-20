'use strict';

/* =========================================================
   LEGACY BACKEND TEST RUNNER
   ---------------------------------------------------------
   Boots the Node + SQLite server on a private port with a
   throwaway database, runs test/legacy-api.js against it,
   then shuts everything down. Nothing touches your real
   data/typemaster.db and nothing needs to be running first.

     npm run test:legacy
========================================================= */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.TM_TEST_PORT || 3107);
const BASE = `http://127.0.0.1:${PORT}`;
const DB_FILE = path.join(
  os.tmpdir(),
  `typemaster-test-${process.pid}-${Date.now()}.db`
);

const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
  env: Object.assign({}, process.env, {
    PORT: String(PORT),
    HOST: '127.0.0.1',
    TYPERMASTER_DB: DB_FILE,
    DEV_RESET_LINKS: '1'
  }),
  stdio: ['ignore', 'pipe', 'pipe']
});

let serverLog = '';
server.stdout.on('data', (chunk) => { serverLog += chunk; });
server.stderr.on('data', (chunk) => { serverLog += chunk; });

function cleanup(code) {
  try { server.kill(); } catch (_) { /* already gone */ }
  try { fs.unlinkSync(DB_FILE); } catch (_) { /* never created */ }
  try { fs.unlinkSync(DB_FILE + '-wal'); } catch (_) { /* optional */ }
  try { fs.unlinkSync(DB_FILE + '-shm'); } catch (_) { /* optional */ }
  process.exitCode = code;
}

async function waitForServer(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`server exited early (code ${server.exitCode}):\n${serverLog}`);
    }
    try {
      const res = await fetch(`${BASE}/`);
      if (res.ok) return;
    } catch (_) {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`server did not answer within ${timeoutMs} ms:\n${serverLog}`);
}

async function main() {
  await waitForServer();
  console.log(`legacy server ready on ${BASE} (db: ${DB_FILE})\n`);

  const runner = spawn(process.execPath, [path.join(__dirname, 'legacy-api.js')], {
    env: Object.assign({}, process.env, { TM_TEST_BASE: BASE }),
    stdio: 'inherit'
  });

  const code = await new Promise((resolve) => {
    runner.on('exit', (exitCode) => resolve(exitCode === null ? 1 : exitCode));
  });

  cleanup(code);
}

main().catch((error) => {
  console.error(error.message);
  cleanup(1);
});
