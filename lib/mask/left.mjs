// Tokens left in files of the project by whatever a command did. The files changed since the last look are read after a command, for
// a short time, and once more with more time before the turn ends. Nothing is put back here: the text may be the file's own. It is
// said which file holds what, once for each.
import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { within } from '../contained.mjs';
import { placeOf } from '../places.mjs';
import { oneLine } from '../util.mjs';
import { changeVault, nearTokens, openVault, vaultDir, vaultName } from './vault.mjs';
import { mendWaiting, namesIn } from './waiting.mjs';

const SKIP = /^(?:\.git|\.lazyel|node_modules|__pycache__|\.?venv)$/, FILE_MAX = 8 * 1024 * 1024, SLACK_MS = 100;
const AFTER_MS = 120, STOP_MS = 1500;
const mark = (home, id) => join(vaultDir(home), 'writes', `${vaultName(id)}.looked`);
const rootsOf = (input) => [...new Set([input.cwd, ...(input.workspacePaths ?? [])].filter((path) => typeof path === 'string' && path).map((path) => placeOf(path)).filter(Boolean))]
  .filter((root, i, all) => dirname(root) !== root && !all.some((other, k) => k !== i && other !== root && within(other, root)));

function heldBy(path, size, vault) {
  if (!size || size > FILE_MAX) return [];
  const fd = openSync(path, 'r'), head = Buffer.alloc(Math.min(size, 4096));
  try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
  if (head.includes(0)) return [];
  const text = readFileSync(path, 'utf8');
  return [...[...namesIn(text)].filter((name) => !name.startsWith('원문-') && vault.value(name) !== undefined).map((name) => `[${name}]`),
    ...nearTokens(text, vault).map(([written]) => written).filter((written) => !vault.data.own?.includes(`${path}\0${written}`))];
}

// The folders nearest to the top first. `whole`: nothing was left out for want of time.
function changedFiles(roots, since, until) {
  const files = [], queue = [...roots];
  for (let i = 0; i < queue.length; i += 1) {
    if (performance.now() > until) return { files, whole: false };
    let entries;
    try { entries = readdirSync(queue[i], { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const path = join(queue[i], entry.name);
      if (entry.isDirectory()) { if (!SKIP.test(entry.name)) queue.push(path); continue; }
      if (!entry.isFile()) continue;
      try { const stat = statSync(path); if (stat.ctimeMs >= since) files.push([path, stat.size]); } catch { /* gone again */ }
    }
  }
  return { files, whole: true };
}

// `[[path below its root, tokens]]` of files that hold tokens, or what was meant as one, each told once; with `all`, every one that still does.
export function leftTokens(input, home, id, { settings, all = false } = {}) {
  const vault = id ? openVault(home, id) : null;
  if (!vault || vault.empty) return [];
  const file = mark(home, id), roots = rootsOf(input), began = Date.now(), told = vault.data.left ?? {}, now = {};
  let since = vault.data.since ?? 0;
  try { since = Math.max(since, statSync(file).mtimeMs); } catch { /* the first look */ }
  // A write whose own hook has not come yet is no token left behind.
  mendWaiting(home, roots);
  const { files, whole } = changedFiles(roots, since, performance.now() + (all ? STOP_MS : AFTER_MS));
  for (const path of all ? Object.keys(told) : []) if (!files.some(([other]) => other === path)) try { files.push([path, statSync(path).size]); } catch { /* gone */ }
  for (const [path, size] of files) try { const names = heldBy(path, size, vault); if (names.length) now[path] = names; } catch { /* gone again */ }
  // Only a look that saw everything moves the mark.
  if (whole) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, '', { mode: 0o600 });
    utimesSync(file, new Date(began - SLACK_MS), new Date(began - SLACK_MS));
  }
  const fresh = Object.entries(now).filter(([path, names]) => all || names.some((name) => !told[path]?.includes(name)));
  if (fresh.length && !all) changeVault(home, id, (given) => { given.data.left = { ...given.data.left, ...now }; }, settings);
  return fresh.map(([path, names]) => [roots.map((root) => (within(root, path) ? relative(root, path) : null)).find(Boolean) ?? basename(path), names]);
}

export const leftLine = (found) => `라젤: 파일에 가린 표가 글자 그대로 남았다: ${found.slice(0, 5).map(([path, names]) => `${JSON.stringify(path)} ${names.slice(0, 5).map((name) => oneLine(name, 40)).join(' ')}`).join(', ')}${found.length > 5 ? ` 외 ${found.length - 5}개` : ''}. 그 파일을 파일 쓰기 도구로 표를 대괄호까지 그대로([전화-1] 꼴) 넣어 통째로 다시 쓴다(그때 실제 값이 들어간다). 커밋했으면 그 커밋에도 남아 있다고 사람에게 알린다. 원래 그런 글이면 그대로 둔다.`;
