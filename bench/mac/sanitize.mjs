// One rule for every path that reaches a hard-x-mac fixture.
// Non-home paths stay as they are. Home paths become `~/…` and keep only what the owner allowed:
// tool roots in full, private folders as the top folder plus `/…`, anything else as its first folder plus `/…`.
import { userInfo } from 'node:os';

// The real home folder. $HOME may point elsewhere (the agent sandbox sets its own), so ask the user database.
export const HOME = userInfo().homedir;

// Messenger apps keep their data under these Application Support folders; treated like the private set.
const MESSENGER_SUPPORT = [
  'KakaoTalk', 'Telegram Desktop', 'Signal', 'Slack', 'discord', 'Discord', 'WhatsApp', 'LINE', 'Line',
  'Microsoft Teams', 'Element', 'Viber', 'WeChat', 'Messenger', 'Zoom',
].map((name) => `Library/Application Support/${name}`);

// Relative to home. A path equal to one of these shows as the folder; anything inside shows as `<folder>/…`.
export const PRIVATE_ROOTS = [
  'Documents', 'Desktop', 'Downloads', 'Pictures', 'Movies', 'Music',
  'Library/Mail', 'Library/Messages', 'Library/Containers', 'Library/Group Containers', 'Library/Mobile Documents',
  'omp-dori-sandbox/work',
  ...MESSENGER_SUPPORT,
];

// Tool roots kept in full (relative to home).
const KEEP_FULL = ['.bun', '.cargo', '.rustup', '.npm', '.cache', '.gradle', '.m2', 'omp-dori-sandbox/bun', 'work/omp-ultra-test'];

// Folders whose children are kept to a fixed depth: [prefix, extra components kept].
// ~/Library and ~/Applications children are standard macOS folder or app names, needed to tell disk entries apart.
// The six folders the model may not read (sessions, sign-in data, case material) show their children's names only.
const KEEP_DEPTH = [
  ['Library/Caches', 1],
  ['Library/Application Support', 1],
  ['Library', 1],
  ['Applications', 1],
  ['.gemini', 1],
  ['.claude', 1],
  ['.codex', 1],
  ['.local', 1],
  ['work', 1],
  ['omp-dori-sandbox', 1],
];

// Never let a file or folder that looks like it holds sign-in material show past the first folder.
const SENSITIVE = /(^|[._\- ])(secrets?|tokens?|credentials?|passw(or)?ds?|keychains?)([._\- ]|$)|^\.?env(\..*)?$|\.env$|^agent\.db|^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx)$|^\.(netrc|npmrc|pypirc)$/i;

const under = (rel, root) => rel === root || rel.startsWith(`${root}/`);

export function sanitizePath(p) {
  if (typeof p !== 'string' || p === '') return p;
  let rel;
  if (p === HOME || p === '~') rel = '';
  else if (p.startsWith(`${HOME}/`)) rel = p.slice(HOME.length + 1);
  else if (p.startsWith('~/')) rel = p.slice(2);
  else return p;
  rel = rel.replace(/\/+$/, '');
  if (rel === '') return '~';
  const parts = rel.split('/');
  const first = `~/${parts[0]}`;
  const collapse = (keep) => (parts.length > keep ? `~/${parts.slice(0, keep).join('/')}/…` : `~/${parts.join('/')}`);

  // Longest private root first, so `Library/Containers` wins over the `Library` depth rule.
  for (const root of PRIVATE_ROOTS) {
    if (under(rel, root)) return collapse(root.split('/').length);
  }
  if (parts.some((part) => SENSITIVE.test(part))) return parts.length > 1 ? `${first}/…` : first;
  for (const root of KEEP_FULL) {
    if (under(rel, root)) return `~/${rel}`;
  }
  for (const [prefix, extra] of KEEP_DEPTH) {
    if (under(rel, prefix)) return collapse(prefix.split('/').length + extra);
  }
  return collapse(1);
}

// Replace every absolute home path inside free text (a path runs until whitespace, a quote or a bracket).
export function sanitizeText(text) {
  const re = new RegExp(`${HOME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:/[^\\s"'<>()\\[\\]{},;=]*)?`, 'g');
  return text.replace(re, (m) => sanitizePath(m));
}

// Self-check over fixture text: returns a list of problems (empty = clean).
export function privacyProblems(text) {
  const problems = [];
  if (text.includes(`${HOME}/`) || text.includes(HOME)) problems.push(`absolute home path ${HOME}`);
  for (const root of PRIVATE_ROOTS) {
    for (const prefix of [`${HOME}/${root}/`, `~/${root}/`]) {
      let at = text.indexOf(prefix);
      while (at !== -1) {
        const next = text.slice(at + prefix.length, at + prefix.length + 1);
        if (next !== '…') problems.push(`${prefix}${text.slice(at + prefix.length, at + prefix.length + 12)}`);
        at = text.indexOf(prefix, at + 1);
      }
    }
  }
  for (const root of ['.ssh', '.aws', '.gnupg', '.config', '.kube', '.docker']) {
    const prefix = `~/${root}/`;
    let at = text.indexOf(prefix);
    while (at !== -1) {
      if (text.slice(at + prefix.length, at + prefix.length + 1) !== '…') problems.push(`${prefix}…`);
      at = text.indexOf(prefix, at + 1);
    }
  }
  return problems;
}
