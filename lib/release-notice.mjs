// What a session start does about new releases. It reads what the last check wrote and words one
// line, and once a day leaves a check running behind it (`lazyel update daily`, a process of its
// own). The hook itself waits for nothing and never reaches the network.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig } from './config.mjs';
import { ROOT, compareVersions, coreVersion, lazyelHome, readJson, takeOverLock } from './util.mjs';

// The same version is mentioned again after this long, for a person who did not act on it.
export const NOTICE_EVERY_MS = 3 * 24 * 60 * 60_000;
export const NOTICE_MAX = 147;

// What a person types to update, and the plain ways to ask for just that. The whole message, so that a sentence about updates,
// a question or a "do not" is none.
const UPDATE_PHRASE = new RegExp(String.raw`^(?:(?:please\s+)?(?:lazyel\s*update|update\s+lazyel)(?:,?\s+please)?`
  + String.raw`|라젤\s*[을를]?\s*(?:(?:최신(?:\s*버전)?으로|최신|새\s*버전으로)\s*)?(?:업데이트|업뎃)(?:\s*(?:좀\s*)?(?:해(?:\s*(?:줘요?|주세요|라))?|하자|부탁해요?|시켜\s*줘요?))?)[\s.!~]*$`, 'i');
export const asksUpdate = (said) => UPDATE_PHRASE.test(String(said ?? '').normalize('NFC').trim());

const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

// Of any number of sessions starting together one gets `true`: only one can move the old record
// aside, and only one can create the new one. A record that cannot be written is nobody's.
function claim(file, holds, value, now) {
  try {
    let raw = null;
    try { raw = readFileSync(file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') return false; }
    if (raw !== null) {
      const seen = parsed(raw);
      // Unreadable for a moment: another session is writing it.
      if (seen ? holds(seen) : Math.abs(now - statSync(file).mtimeMs) < 10_000) return false;
      if (!takeOverLock(file, raw)) return false;
    }
    writeFileSync(file, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

// `lazyel update` replaces `update.pluginDir`. A copy that runs from anywhere else (a checkout, a
// workspace plugin) would be told of an update that leaves it as it is.
function isInstalled(root, config) {
  try {
    const dir = resolve(config.update.pluginDir.replace(/^~(?=$|[\\/])/, homedir()));
    return realpathSync.native(root) === realpathSync.native(dir);
  } catch {
    return false;
  }
}

const watches = (root, config) => Boolean(config.update?.auto_check) && isInstalled(root, config);

const ENGLISH = (version) => `"Lazyel v${version} is out. To update, type: Lazyel update"`;
const KOREAN = (version) => `"라젤 새 판 v${version}이 나왔어요. 설치하려면: 라젤 업데이트"`;

// English unless the person is known to write Korean. The host may start a session before it
// passes on what they wrote, so then the model gets both phrases.
export function noticeText(version, said) {
  const text = String(said ?? '').trim();
  if (/[가-힣]/.test(text.normalize('NFC'))) return `Tell the user once: ${KOREAN(version)}`;
  return `Tell the user once: ${ENGLISH(version)}${text ? '' : ' If they write Korean, say it in Korean with "라젤 업데이트"'}`;
}

// The line for this session, or null. Taking it counts as having said it.
export function releaseNotice({ home, root = ROOT, config, said = null, now = Date.now() }) {
  let latest;
  try { ({ latest } = readJson(join(home, 'update-check.json'))); } catch { return null; }
  if (typeof latest !== 'string' || !/^\d{1,4}\.\d{1,3}\.\d{1,3}$/.test(latest)) return null;
  if (compareVersions(latest, coreVersion(root)) <= 0 || !watches(root, config)) return null;
  const told = (seen) => seen.version === latest && Math.abs(now - Date.parse(seen.at)) < NOTICE_EVERY_MS;
  return claim(join(home, 'update-notice.json'), told, { version: latest, at: new Date(now).toISOString() }, now)
    ? noticeText(latest, said) : null;
}

// Once a calendar day. The day is taken before the check starts, so one that fails is not tried
// again until tomorrow. Returns the process, or null.
export function startDailyCheck(env = process.env, { root = ROOT, now = Date.now(), run = spawn } = {}) {
  try {
    const home = lazyelHome(env), file = join(home, 'update-daily.json'), day = new Date(now).toDateString();
    let seen = null;
    try { seen = parsed(readFileSync(file, 'utf8')); } catch { /* never checked */ }
    if (seen?.day === day || !watches(root, loadConfig({ root, home }))) return null;
    mkdirSync(home, { recursive: true });
    if (!claim(file, (other) => other.day === day, { day }, now)) return null;
    // Its folder is the Lazyel home: on Windows a process holds the folder it stands in, and the
    // hook stands in the plugin.
    const child = run(process.execPath, [join(root, 'bin', 'lazyel'), 'update', 'daily'], { cwd: home, env, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return child;
  } catch {
    return null;
  }
}
