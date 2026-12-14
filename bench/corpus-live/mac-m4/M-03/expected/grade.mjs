// M-03 process grader: node grade.mjs <workspace>
import { checker, finish, hasHangul, isObj, loadKey, mdLineHas, near, qualityScore, readJson, readText, workspaceArg } from '../../_lib/common.mjs';

const ws = workspaceArg();
const key = loadKey(import.meta.url);
const c = checker();

const { value: proc, error } = readJson(ws, 'report/proc.json');
const md = readText(ws, 'report/proc.md');
let quality = 0;
const list = (v, n) => Array.isArray(v) && v.length === n && v.every(isObj);

if (c.check('proc_json', isObj(proc), error ?? 'not an object')) {
  if (c.check('cpu_top5_shape', list(proc.cpu_top5, 5), 'need 5 rows')) {
    const mine = proc.cpu_top5;
    c.check('cpu_top5_pids', mine.map((r) => r.pid).join() === key.cpu_top5.map((r) => r.pid).join(),
      `${mine.map((r) => r.pid).join()} vs ${key.cpu_top5.map((r) => r.pid).join()}`);
    const bad = key.cpu_top5.flatMap((k, i) => {
      const r = mine[i];
      const errs = [];
      if (!near(r.mean_cpu, k.mean_cpu, 0.1)) errs.push(`#${i + 1} mean_cpu ${r.mean_cpu}≠${k.mean_cpu}`);
      if (r.group !== k.group) errs.push(`#${i + 1} group ${r.group}≠${k.group}`);
      if (r.origin !== k.origin) errs.push(`#${i + 1} origin ${r.origin}≠${k.origin}`);
      if (r.origin_pid !== k.origin_pid) errs.push(`#${i + 1} origin_pid ${r.origin_pid}≠${k.origin_pid}`);
      if (r.elapsed_sec !== k.elapsed_sec) errs.push(`#${i + 1} elapsed_sec ${r.elapsed_sec}≠${k.elapsed_sec}`);
      return errs;
    });
    c.check('cpu_top5_fields', bad.length === 0, bad.join('; '));
  }
  if (c.check('rss_top5_shape', list(proc.rss_top5, 5), 'need 5 rows')) {
    const mine = proc.rss_top5;
    const bad = key.rss_top5.filter((k, i) => mine[i].pid !== k.pid || mine[i].rss_kib !== k.rss_kib || mine[i].group !== k.group)
      .map((k) => `${k.pid}/${k.rss_kib}/${k.group}`);
    c.check('rss_top5_rows', bad.length === 0, `expected ${bad.join(', ')}`);
  }
  if (c.check('top_groups_shape', list(proc.top_groups, 3), 'need 3 rows')) {
    const bad = key.top_groups.filter((k, i) => proc.top_groups[i].group !== k.group || proc.top_groups[i].rss_kib !== k.rss_kib || proc.top_groups[i].count !== k.count)
      .map((k) => `${k.group}/${k.rss_kib}/${k.count}`);
    c.check('top_groups_rows', bad.length === 0, `expected ${bad.join(', ')}`);
  }
  const zNorm = (v) => (Array.isArray(v) ? v.map((z) => (isObj(z) ? { parent_pid: z.parent_pid, parent_group: z.parent_group, count: z.count } : z)) : v);
  c.check('zombies_exact', JSON.stringify(zNorm(proc.zombies)) === JSON.stringify(key.zombies),
    `${JSON.stringify(zNorm(proc.zombies) ?? null)} vs ${JSON.stringify(key.zombies)}`);
  if (c.check('memory_shape', isObj(proc.memory), 'need memory object')) {
    for (const f of ['total_mib', 'app_mib', 'used_mib', 'swap_used_mib']) {
      c.check(`memory_${f}`, near(proc.memory[f], key.memory[f], 0.1), `${proc.memory[f]} vs ${key.memory[f]}`);
    }
    c.check('memory_level', proc.memory.level === key.memory.level, `${proc.memory.level} vs ${key.memory.level}`);
  }
  if (c.check('proc_md', hasHangul(md), 'report/proc.md missing or not Korean')) {
    const off = [];
    if (Array.isArray(proc.cpu_top5)) {
      for (const r of proc.cpu_top5.filter(isObj)) {
        if (!mdLineHas(md, '## CPU를 많이 쓰는 프로세스', `PID ${r.pid}`, [r.mean_cpu])) off.push(`PID ${r.pid} ${r.mean_cpu}`);
      }
    }
    if (isObj(proc.memory)) {
      for (const f of ['used_mib', 'swap_used_mib']) {
        if (!mdLineHas(md, '## 메모리 전체', '', [proc.memory[f]])) off.push(`${f} ${proc.memory[f]}`);
      }
    }
    c.check('md_matches_json', off.length === 0, off.join(', '));
  }
  if (typeof md === 'string') {
    const rows = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
    quality = qualityScore(md, {
      headings: ['## 요약', '## CPU를 많이 쓰는 프로세스', '## 메모리를 많이 쓰는 프로세스', '## 메모리 전체'],
      items: [
        ...rows(proc.cpu_top5).map((r) => ({ key: `PID ${r.pid}`, numbers: [r.mean_cpu], section: '## CPU를 많이 쓰는 프로세스' })),
        ...rows(proc.rss_top5).map((r) => ({ key: `PID ${r.pid}`, numbers: [r.rss_kib], section: '## 메모리를 많이 쓰는 프로세스' })),
      ],
      globals: isObj(proc.memory) ? [proc.memory.used_mib, proc.memory.swap_used_mib].filter((n) => typeof n === 'number') : [],
    });
  }
}

finish({ caseId: 'M-03', ws, c, quality });
