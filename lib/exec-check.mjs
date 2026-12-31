// Runs one done-check command and prints how it ended as one JSON line. It is a process of its own
// because the CLI waits for the command synchronously, and only a live parent can stop a command
// that outstays its time together with everything that command started.
// usage: node exec-check.mjs "<command>" <timeout ms>

import { isUtf8 } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import { nodePass } from './guards/node-totals.mjs';

const KEEP = 1024 * 1024;
const [command, limit, capture, sourceFile] = process.argv.slice(2);
const windows = process.platform === 'win32';
const chunks = [], stdout = [];
let stdoutSize = 0;
let kept = 0;
let timedOut = false;
let truncated = false;
let done = false;

// The command leads its own process group, so the whole group can be signalled at once.
// Short admission has already bound the exact `node --test test/<name>.test.mjs` command.
const nodeTest = capture === 'node-test';
// Mutation syntax probes use the approved interpreter without invoking a shell
// or importing the product. The file name is always a separate argument.
const pythonSyntax = capture === 'python-syntax';
const args = pythonSyntax
  ? ['-B', '-S', '-c', 'import sys; p=sys.argv[1]; compile(open(p,"rb").read(),p,"exec")', sourceFile]
  : nodeTest ? command.split(' ').slice(1) : [];
// Dot prints the same mark for a pass and a skip. For a direct invocation,
// collect a TAP footer in the same run without touching shell expressions.
function collectTotals(line) {
  if (capture || !line.includes('--test-reporter') || line.includes('--test-reporter-destination')) return line;
  // Mask literal arguments at their original offsets: a file name or test pattern
  // can itself contain " --test-reporter=dot ". Leave shell expressions alone.
  const literal = windows ? /"[\p{L}\p{M}\p{N}_./= -]*"/gu : /(["'])[\p{L}\p{M}\p{N}_./= -]*\1/gu;
  const bare = line.replace(literal, word => '_'.repeat(word.length));
  if (!/^node[ \t]+--test[ \t]+[\p{L}\p{M}\p{N}_./= \t-]+$/u.test(bare) || /[ \t]--[ \t]/.test(bare)) return line;
  const dot = /[ \t]--test-reporter(?:=|[ \t]+)dot(?=[ \t]|$)/.exec(bare);
  if (!dot) return line;
  const end = dot.index + dot[0].length;
  return line.slice(0, end) + ' --test-reporter-destination=stderr --test-reporter=tap --test-reporter-destination=stdout' + line.slice(end);
}
const withTotals = collectTotals(command);
const child = spawn(nodeTest ? process.execPath : withTotals, args, {
  shell: !nodeTest && !pythonSyntax, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

const keep = (chunk) => {
  chunks.push(chunk);
  kept += chunk.length;
  // Only the end of a long output is kept: that is where the failure is.
  if (kept > KEEP) truncated = true;
  while (kept - chunks[0].length >= KEEP) kept -= chunks.shift().length;
};
// A posttest can push the whole reporter footer out of the retained tail.
// Carry enough bytes to recognize a footer split across reads (including UTF-8).
let tapPass, overlap = Buffer.alloc(0);
child.stdout.on('data', chunk => {
  keep(chunk);
  stdoutSize += chunk.length;
  if (stdoutSize <= KEEP) stdout.push(chunk);
  if (capture === 'stdout' || tapPass === true) return;
  const bytes = Buffer.concat([overlap, chunk]);
  tapPass = nodePass(bytes.toString(), tapPass);
  overlap = bytes.subarray(-512);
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
  const bytes = Buffer.concat(chunks);
  const output = bytes.toString('utf8');
  const complete = stdoutSize <= KEEP ? Buffer.concat(stdout) : null;
  const parity = complete && isUtf8(complete)
    ? complete.toString('utf8').split(/\r?\n/).filter(line => line.startsWith('LZ-PARITY ')).join('\n')
    : null;
  process.stdout.write(JSON.stringify({ ...(capture === undefined && {parity}), exit: null, signal: null, timedOut, error: null, ...result, output,
    ...((truncated || withTotals !== command) && tapPass !== undefined ? { tapPass } : {}), ...(capture==='stdout'?{truncated, invalidUtf8:!isUtf8(bytes)}: {}) }), () => process.exit(0));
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
