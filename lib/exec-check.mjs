// Runs one done-check command and prints how it ended as one JSON line. It is a process of its own
// because the CLI waits for the command synchronously, and only a live parent can stop a command
// that outstays its time together with everything that command started.
// usage: node exec-check.mjs "<command>" <timeout ms>

import { spawn, spawnSync } from 'node:child_process';

const KEEP = 1024 * 1024;
const [command, limit, capture] = process.argv.slice(2);
const windows = process.platform === 'win32';
const chunks = [];
let kept = 0;
let timedOut = false;
let truncated = false;
let done = false;

// The command leads its own process group, so the whole group can be signalled at once.
// Short admission has already bound the exact `node --test test/<name>.test.mjs` command.
const direct = capture === 'node-test';
const child = spawn(direct ? process.execPath : command, direct ? command.split(' ').slice(1) : [], {
  shell: !direct, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

const keep = (chunk) => {
  chunks.push(chunk);
  kept += chunk.length;
  // Only the end of a long output is kept: that is where the failure is.
  if (kept > KEEP) truncated = true;
  while (kept - chunks[0].length >= KEEP) kept -= chunks.shift().length;
};
// The TAP totals can precede a package's posttest output. Keep their meaning
// even when the corresponding bytes no longer fit in the log buffer.
let tapPass, partial = '';
child.stdout.on('data', chunk => {
  keep(chunk);
  if (capture === 'stdout' || tapPass === true) return;
  const text = partial + chunk.toString('latin1');
  for (const match of text.matchAll(/^# pass (\d+)\r?\n/gm)) {
    tapPass ||= match[1] !== '0';
  }
  const tail = text.slice(text.lastIndexOf('\n') + 1);
  partial = tail.length <= 32 ? tail : '!';
});
if (capture === 'stdout') child.stderr.resume();
else child.stderr.on('data', keep);

function stopAll() {
  if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

function finish(result) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  const output = Buffer.concat(chunks).toString('utf8');
  process.stdout.write(JSON.stringify({ exit: null, signal: null, timedOut, error: null, ...result, output,
    ...(truncated && tapPass !== undefined ? { tapPass } : {}), ...(capture==='stdout'?{truncated}: {}) }), () => process.exit(0));
}

const timer = setTimeout(() => {
  timedOut = true;
  stopAll();
  // The exit event follows the kill. If something still holds on, the report goes out anyway.
  setTimeout(() => finish({}), 2000).unref();
}, Number(limit));

child.on('error', (error) => finish({ error: error.message }));
// The pipes close once the command and whatever it started have let go of them. A background
// process left behind may never do that, so the report does not wait for it past a short moment.
let ended = {};
child.on('exit', (code, signal) => {
  ended = { exit: code, signal: timedOut ? null : signal };
  setTimeout(() => {
    if (done) return;
    stopAll();
    finish(ended);
  }, 300).unref();
});
child.on('close', () => {
  if (done) return;
  // A POSIX descendant can close both pipes and continue in the original process group.
  if (!windows && child.pid) stopAll();
  finish(ended);
});
