// Which token stands for which value, one file per conversation (its subagents share it) under the Lazyel
// home: 0600 in a 0700 folder, named by the hash of the conversation id. It is the only place the two stand
// side by side. Values go after `days` without use or with `lazyel mask forget`; the numbers already given out stay,
// so that a token the model still holds is never given to another value.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJson, sha256, writeAtomic } from '../util.mjs';
import { restrictToUser } from '../win-acl.mjs';
import { KIND_NAMES, sameAs } from './detect.mjs';

const DAY = 24 * 60 * 60_000;
const GONE_DAYS = 90;
const NAME = /^[a-f0-9]{64}\.json$/;
// As the other lists of the Lazyel home name a conversation.
const sessionDigest = (id) => (typeof id === 'string' && id.trim() ? sha256(id) : null);
export const vaultName = sessionDigest;
export const vaultDir = (home) => join(home, 'mask');

// `[전화-1]`; `[전화-1b]` is the same number written another way; `[전화-1:5678]` shows its end. A model writing Markdown or a
// pattern puts a backslash before the brackets.
export const TOKEN = /(\\?)\[([가-힣A-Za-z]{1,8})-(\d{1,7})([b-z]?)(?::[0-9A-Za-z]{1,4})?\1\]/g;
export const hasToken = (text) => new RegExp(TOKEN.source).test(text);

// The same token written a little differently: without its brackets, with a blank or another dash, in English, with a backslash on one
// side. No value is put back for it. As a model wrote it, with the token that was meant; nothing for a number nobody was given.
const ENGLISH = { phone: '전화', tel: '전화', mobile: '전화', email: '이메일', 'e-mail': '이메일', mail: '이메일', address: '주소', account: '계좌', card: '카드', password: '비밀', secret: '비밀', passport: '여권', plate: '차량', name: '이름', rrn: '주민' };
const DASHES = '-_\u2010-\u2015\u2212\uff0d';
export function nearTokens(given, vault) {
  if (!vault || vault.empty || !/[0-9０-９]/.test(given)) return [];
  const kinds = [...new Set(Object.keys(vault.data.values).map((name) => name.replace(/-\d+[b-z]?$/, '')))].filter((kind) => kind !== '원문').map((kind) => kind.normalize('NFC'));
  const out = new Map(), number = '([0-9０-９]{1,7})([A-Za-z]?)(?::[0-9A-Za-z]{1,4})?';
  // What is right is taken out first. `\[전화-1]` leaves its backslash behind.
  const text = given.replace(TOKEN, (all, slash, kind, n, spelling, at) => (vault.value(`${kind}-${n}${spelling}`) === undefined || !slash && /(?<!\\)\\$/.test(given.slice(Math.max(0, at - 2), at)) ? all : ' ')).normalize('NFC');
  const meant = (kind, n, spelling) => { const name = `${kind}-${Number(n.normalize('NFKC'))}`, low = spelling.toLowerCase(); return [name + low, name].find((one) => vault.value(one) !== undefined); };
  const look = (re) => { for (const m of text.matchAll(re)) { const name = meant(ENGLISH[m[1].toLowerCase()] ?? m[1], m[2], m[3] ?? ''); if (name) out.set(m[0].trim(), `[${name}]`); } };
  const own = kinds.map((kind) => kind.replace(/[^가-힣A-Za-z]/g, '')).filter(Boolean).join('|'), open = '[\\[［【<{]', close = '[\\]］】>}]';
  if (!own) return [];
  look(new RegExp(`(?:\\\\?[\\[［【<{(])?(?<![가-힣A-Za-z0-9])(${own})\\s?[${DASHES}]\\s?${number}(?![A-Za-z0-9]|[-.]\\d)(?:\\\\?[\\]］】>})])?`, 'gu'));
  look(new RegExp(`${open}\\s?(${own})\\s?${number}\\s?${close}`, 'gu'));
  // `rows[card - 1]` is a place in a list.
  look(new RegExp(`(?<![\\w$)\\]])\\[(${Object.keys(ENGLISH).join('|')})[${DASHES} ]${number}\\]`, 'giu'));
  return [...out];
}

const blank = () => ({ version: 1, next: {}, values: {}, reserved: [], since: Date.now() });

const UNREAD = '가림 기록을 읽지 못했다';

export class Vault {
  constructor(home, id, data, name = sessionDigest(id)) {
    this.file = join(vaultDir(home), `${name}.json`);
    this.home = home;
    this.data = data ?? blank();
    this.fresh = !data;
    this.#index();
  }

  #index() {
    this.same = new Map();
    for (const [name, value] of Object.entries(this.data.values)) {
      const [, kind, n] = /^(.+)-(\d+)[b-z]?$/.exec(name);
      this.same.set(`${kind}:${sameAs(kind, value)}`, Number(n));
      this.same.set(`=${kind}:${value}`, name);
    }
  }

  get empty() { return !Object.keys(this.data.values).length; }
  get gone() { return this.empty && Object.keys(this.data.next).length > 0; }

  // What is found again without its label: numbers by their digits, the rest as it was written.
  get known() {
    const digits = new Map(), texts = [];
    for (const [name, value] of Object.entries(this.data.values)) {
      const kind = name.replace(/-\d+[b-z]?$/, '');
      if (['주민', '외국인', '카드', '계좌'].includes(kind)) digits.set(sameAs(kind, value), kind);
      else if ((kind === '비밀' && value.length >= 8 || kind === '여권' || kind === '주소') && texts.length < 2000) texts.push({ kind, value });
    }
    return { digits, texts: texts.sort((a, b) => b.value.length - a.value.length) };
  }

  name(kind, value) { return this.same.get(`=${kind}:${value}`) ?? null; }

  take(kind, value) {
    const had = this.name(kind, value);
    if (had) return had;
    const key = `${kind}:${sameAs(kind, value)}`;
    let n = this.same.get(key), spelling = '';
    if (n !== undefined) {
      spelling = [...'bcdefghijklmnopqrstuvwxyz'].find((c) => !Object.hasOwn(this.data.values, `${kind}-${n}${c}`) && !this.data.reserved.includes(`${kind}-${n}${c}`));
      if (!spelling) n = undefined;
    }
    if (n === undefined) {
      n = this.data.next[kind] ?? 1;
      while (this.data.reserved.includes(`${kind}-${n}`)) n += 1;
      this.data.next[kind] = n + 1;
      spelling = '';
      this.same.set(key, n);
    }
    const name = `${kind}-${n}${spelling}`;
    this.data.values[name] = value;
    this.same.set(`=${kind}:${value}`, name);
    return name;
  }

  value(name) { return Object.hasOwn(this.data.values, name) ? this.data.values[name] : undefined; }

  // A token nobody was given: one the model made up, or one whose value is gone.
  lost(kind, n, name) {
    if (this.value(name) !== undefined || this.data.reserved.includes(`${kind}-${n}`)) return false;
    return Object.hasOwn(KIND_NAMES, kind) || Object.hasOwn(this.data.next, kind);
  }
}

export function openVault(home, id, name = sessionDigest(id)) {
  if (!name) return null;
  let data = null;
  const file = join(vaultDir(home), `${name}.json`);
  try { data = readJson(file); } catch (error) { if (error.code !== 'ENOENT') throw new Error(UNREAD); }
  // The words of a parse error hold a piece of the file.
  if (data && (data.version !== 1 || typeof data.values !== 'object')) throw new Error(UNREAD);
  return new Vault(home, id, data, name);
}

// Tool calls may end together: numbers are given out under a lock, on the newest copy.
export function changeVault(home, id, change, { days = 7 } = {}) {
  const dir = vaultDir(home);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform === 'win32') restrictToUser(dir);
  }
  const lock = join(dir, `${sessionDigest(id)}.lock`), wait = new Int32Array(new SharedArrayBuffer(4));
  for (let tries = 0; ; tries += 1) {
    try { closeSync(openSync(lock, 'wx', 0o600)); break; } catch (error) {
      if (error.code !== 'EEXIST' || tries >= 400) throw error;
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 10_000) rmSync(lock, { force: true });
      else Atomics.wait(wait, 0, 0, 5);
    }
  }
  try {
    const vault = openVault(home, id);
    if (vault.fresh) expire(home, days);
    const out = change(vault);
    writeAtomic(vault.file, JSON.stringify(vault.data));
    return out;
  } finally { rmSync(lock, { force: true }); }
}

// Used today: the days count from the last use.
export function touch(vault) {
  try { if (Date.now() - statSync(vault.file).mtimeMs > DAY / 4) utimesSync(vault.file, new Date(), new Date()); } catch { /* not written yet */ }
}

const files = (home) => { try { return readdirSync(vaultDir(home)).filter((name) => NAME.test(name)).map((name) => join(vaultDir(home), name)); } catch { return []; } };
const strip = (file) => {
  let data;
  try { data = readJson(file); } catch { rmSync(file, { force: true }); return 0; }
  const count = Object.keys(data.values ?? {}).length;
  if (count) writeAtomic(file, JSON.stringify({ ...data, values: {} }));
  return count;
};

export function expire(home, days, now = Date.now()) {
  for (const file of files(home)) {
    try {
      const age = now - statSync(file).mtimeMs;
      if (age > GONE_DAYS * DAY) { rmSync(file, { force: true }); rmSync(join(vaultDir(home), 'writes', `${basename(file, '.json')}.looked`), { force: true }); }
      else if (age > days * DAY) { const at = statSync(file); strip(file); utimesSync(file, at.atime, at.mtime); }
    } catch { /* another hook was first */ }
  }
}

// How many values were taken out, over all conversations.
export const forget = (home) => files(home).reduce((n, file) => n + strip(file), 0);

// After a time with the mask off, what came in then is not looked at as if it had slipped through.
export function lookAnew(home) {
  for (const file of files(home)) {
    try { const data = readJson(file); if (data.scan) { delete data.scan; writeAtomic(file, JSON.stringify(data)); } } catch { /* being written */ }
  }
}

export function holdings(home) {
  const out = [];
  for (const file of files(home)) {
    try { out.push({ file, used: statSync(file).mtime, data: readJson(file) }); } catch { /* being written */ }
  }
  return out.filter(({ data }) => Object.keys(data.values ?? {}).length).sort((a, b) => b.used - a.used);
}
