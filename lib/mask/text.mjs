// A text on its way to the model, with a token in place of every value, and back.
import { KIND_NAMES, lastDigits, splitPersonal, withoutUnseen, wordPattern } from './detect.mjs';
import { maskSettings, readWords } from './settings.mjs';
import { TOKEN, changeVault, hasToken, openVault, touch } from './vault.mjs';

const TAILED = new Set(['전화', '카드', '계좌']);

// A conversation and its subagents keep one list.
export const maskId = (input) => input?.rootConversationId || input?.conversationId || null;

export function finder(home, { vault = null, header = '', file = false } = {}) {
  return { words: wordPattern(readWords(home)), known: vault?.known ?? null, header, hasToken, file };
}

// `file`: the text is a file's own, so a token's spelling in it is the file's and gets a token itself.
export function maskText(given, { home, id, settings, header = '', file = false }) {
  const vault = id ? openVault(home, id) : null;
  const parts = [];
  const reserve = new Set();
  // Without its colours where that shows something to mask; a token is to stand for the value alone.
  const look = finder(home, { vault, header, file }), bare = withoutUnseen(given), cut = splitPersonal(bare, look);
  const text = bare !== given && cut.some((part) => typeof part !== 'string') ? bare : given;
  for (const part of text === given && bare !== given ? [given] : cut) {
    if (typeof part !== 'string') { parts.push(part); continue; }
    let at = 0;
    for (const m of part.matchAll(TOKEN)) {
      const number = `${m[2]}-${m[3]}`;
      if (vault?.value(number + m[4]) !== undefined) {
        if (!file) continue;
        parts.push(part.slice(at, m.index), { kind: '원문', value: m[0] });
        at = m.index + m[0].length;
      } else if (Object.hasOwn(KIND_NAMES, m[2]) || Object.hasOwn(vault?.data.next ?? {}, m[2])) {
        for (const name of [number, number + m[4]]) if (!vault?.data.reserved.includes(name)) reserve.add(name);
      }
    }
    parts.push(part.slice(at));
  }
  const finds = parts.filter((part) => typeof part !== 'string');
  if (!finds.length && !(reserve.size && vault)) return text;
  const named = new Map();
  const give = (from) => { for (const find of finds) { const name = from.name(find.kind, find.value); if (name) named.set(find, name); } };
  if (vault) give(vault);
  if (named.size < finds.length || reserve.size || finds.some((find) => find.broken && !vault.data.broken?.includes(named.get(find)))) {
    if (!id) throw new Error('대화를 알 수 없다');
    changeVault(home, id, (now) => {
      const room = 4096 - now.data.reserved.length;
      now.data.reserved.push(...[...reserve].filter((name) => !now.data.reserved.includes(name)).slice(0, Math.max(0, room)));
      for (const find of finds) {
        const name = now.take(find.kind, find.value);
        named.set(find, name);
        if (find.broken && !now.data.broken?.includes(name)) now.data.broken = [...now.data.broken ?? [], name];
      }
    }, settings);
  } else touch(vault);
  const tail = ({ kind, value }) => (settings.last_digits && TAILED.has(kind) ? `:${lastDigits(value, settings.last_digits)}` : '');
  return parts.map((part) => (typeof part === 'string' ? part : `[${named.get(part)}${tail(part)}]`)).join('');
}

// Every token back to its value. `lost`: tokens with no value behind them.
export function restoreText(text, vault) {
  const values = [], lost = [];
  const out = text.replace(TOKEN, (all, slash, kind, n, spelling) => {
    const name = `${kind}-${n}${spelling}`, value = vault.value(name);
    if (value === undefined) { if (vault.lost(kind, n, name)) lost.push(all); return all; }
    values.push(value);
    return value;
  });
  return { text: out, values, lost };
}

// What a command of Lazyel prints where the host's agent runs it (agy 1.6.7 says so in the environment). A person's own terminal shows
// the real values. Where the hook behind the command runs, it finds nothing left to mask.
export function forAgent(text, { home, env }) {
  const settings = maskSettings(home), id = env.ANTIGRAVITY_ROOT_CONVERSATION_ID || env.ANTIGRAVITY_CONVERSATION_ID;
  if (settings.mode === 'off' || !(id || env.ANTIGRAVITY_AGENT)) return text;
  try { return maskText(text, { home, id, settings }); } catch { return '개인정보를 가리지 못해 내보내지 않는다. 사람이 자기 터미널에서 같은 명령으로 본다'; }
}

// The records of a transcript with the values back in, for checks that run on this machine only. `shown` keeps
// the words of the host where they differ. null where tokens stand whose values are not to be had (forgotten, or a closed
// Lazyel home): a right report would not agree with them.
export function restoreRows(rows, home, id) {
  let vault = null, closed = false, missing = false;
  try { vault = id ? openVault(home, id) : null; } catch { closed = true; }
  if (!closed && !Object.keys(vault?.data.next ?? {}).length) return rows;
  const back = (value) => {
    if (typeof value === 'string') {
      if (!value.includes('[')) return value;
      if (closed) { missing ||= [...value.matchAll(TOKEN)].some(([, , kind]) => Object.hasOwn(KIND_NAMES, kind)); return value; }
      const { text, lost } = restoreText(value, vault);
      missing ||= lost.length > 0;
      return text;
    }
    if (Array.isArray(value)) return value.map(back);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, back(inner)]));
    return value;
  };
  const out = rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const content = back(row.content), calls = back(row.tool_calls);
    return content === row.content && !row.tool_calls ? row : { ...row, content, ...(row.tool_calls && { tool_calls: calls }), ...(content !== row.content && { shown: row.content }) };
  });
  return missing ? null : out;
}
