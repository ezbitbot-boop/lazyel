// What the mask lets through and what it takes by mistake, on the made-up lines of corpus.mjs, through the hook
// process itself. `node bench/mask/measure.mjs [seed]`
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpus } from './corpus.mjs';
import { heldOut } from './held-out.mjs';
import { beforeModel } from '../../lib/mask/events.mjs';
import { maskText } from '../../lib/mask/text.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..'), dir = mkdtempSync(join(tmpdir(), 'lazyel-mask-')), home = join(dir, 'home');
mkdirSync(home);
writeFileSync(join(home, 'config.json'), JSON.stringify({ mask: { mode: 'mask' } }));
const hook = (event, input) => {
  const began = performance.now();
  const ran = spawnSync(process.execPath, [join(root, 'scripts/hook.mjs'), event], { input: JSON.stringify(input), env: { ...process.env, HOME: dir, USERPROFILE: dir, LAZYEL_HOME: home }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { answer: JSON.parse(ran.stdout), ms: performance.now() - began };
};
const settings = { last_digits: 0, days: 7 };
try {
  const seed = Number(process.argv[2] ?? 1101), { table, ...first } = corpus(seed), second = heldOut(seed);
  const personal = [...first.personal, ...second.personal], alike = [...first.alike, ...second.alike];
  const one = (text, i) => maskText(text, { home, id: `line-${i}`, settings });
  const passed = personal.map((row, i) => ({ ...row, out: one(row.text, i) })).filter(({ values, out }) => values.some((v) => out.includes(v)));
  const taken = alike.map((row, i) => ({ ...row, out: one(row.text, `a${i}`) })).filter(({ text, out }) => out !== text);
  const typed = async (rows, name) => { let n = 0; for (const [i, row] of rows.entries()) n += (await beforeModel({ conversationId: `${name}-${i}`, lastUserInput: row.text }, { HOME: dir, LAZYEL_HOME: home })).terminationBehavior === 'terminate'; return n; };
  const { answer } = hook('PostToolUse', { conversationId: 'table', toolCall: { name: 'run_command', args: {} }, result: table.text });
  const shown = answer.overwriteResult ?? table.text;
  console.log(`개인정보 줄 ${personal.length}: 모델에 간 값 ${passed.length}`);
  for (const { as, text, out } of passed) console.log(`  샘 [${as}] ${text} → ${out}`);
  console.log(`비슷한 줄 ${alike.length}: 잘못 가린 줄 ${taken.length}`);
  for (const { as, text, out } of taken) console.log(`  잘못 [${as}] ${text} → ${out}`);
  console.log(`표 40행: 값 ${table.values.length} 가운데 샘 ${table.values.filter((v) => shown.includes(v)).length}, 남아야 할 값 ${table.keeps.length} 가운데 가려짐 ${table.keeps.filter((v) => !shown.includes(v)).length}`);
  if (process.argv.includes('--typed')) console.log(`친 글로 넣었을 때 멈춤: 개인정보 ${await typed(personal, "p")}/${personal.length}, 비슷한 줄 ${await typed(alike, "a")}/${alike.length}`);
  if (process.argv.includes('--time')) {
    const line = (i) => `${i},${corpusLine(i)}\n`;
    function corpusLine(i) { return i % 3 ? alike[i % alike.length].text : personal[i % personal.length].text; }
    for (const [label, size] of [['1KB', 1024], ['100KB', 100 * 1024], ['2MB', 2 * 1024 * 1024]]) {
      let text = '';
      for (let i = 0; Buffer.byteLength(text) < size; i += 1) text += size > 200_000 ? Array.from({ length: 200 }, (_, k) => line(i * 200 + k)).join('') : line(i);
      const runs = (mode, input) => { writeFileSync(join(home, 'config.json'), JSON.stringify({ mask: { mode } })); return Array.from({ length: 12 }, (_, n) => hook('PostToolUse', { conversationId: `t-${label}-${n}`, toolCall: { name: 'run_command', args: {} }, result: input }).ms).slice(2).sort((a, b) => a - b); };
      const show = (list) => `중앙 ${list[5].toFixed(0)}ms (${list[0].toFixed(0)}~${list[9].toFixed(0)})`;
      console.log(`${label}: 켬 ${show(runs('mask', text))}, 끔 ${show(runs('off', text))}`);
    }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
