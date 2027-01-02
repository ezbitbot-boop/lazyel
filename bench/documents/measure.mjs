// node bench/documents/measure.mjs [held|late|last|unseen|final] — the requests against made-up folders. Prints each miss and the counts.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FOLDERS, NOW, final, held, last, late, requests, unseen } from './requests.mjs';
import { askedDocuments } from '../../lib/asked-documents.mjs';

export function makeFolder(name, root) {
  const at = join(root, name);
  for (const [path, file] of Object.entries(FOLDERS[name])) {
    const full = join(at, path), day = file.day ? Date.parse(`${file.day}T09:00:00`) : NOW - 3600_000;
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, file.text ?? file);
    utimesSync(full, day / 1000, day / 1000);
  }
  return at;
}

// What a line says, in the words of requests.mjs.
export function judge(result, folder, [, , , want, ...names]) {
  const line = result?.line ?? '', all = Object.keys(FOLDERS[folder]);
  const named = all.filter((p) => line.includes(`\`${p}\``)).map((p) => p.split('/').pop());
  const none = /맞는 파일이 없다|no such file/.test(line), ask = /어느 것인지 알 수 없다|could be any of|하나뿐이다|was found\. Ask/.test(line);
  const got = !line ? 'silent' : ask ? 'ask' : none ? 'none' : 'pick';
  const same = [...new Set(named)].sort().join() === [...names].sort().join();
  return { ok: got === want && same, got, named };
}

if (process.argv[1] === import.meta.filename) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lazyel-asked-')));
  try {
    const made = new Map(Object.keys(FOLDERS).map((name) => [name, makeFolder(name, root)]));
    const counts = {}, ms = [];
    for (const row of ({ held, late, last, unseen, final })[process.argv[2]] ?? requests) {
      const [id, folder, text, want] = row, began = performance.now();
      const result = askedDocuments(text, made.get(folder), { now: NOW });
      ms.push(performance.now() - began);
      const { ok, got, named } = judge(result, folder, row);
      counts[want] ??= { right: 0, of: 0 };
      counts[want].of += 1;
      if (ok) counts[want].right += 1;
      else console.log(`MISS ${id} want ${want} got ${got} [${named}] | ${text}\n     ${result?.line ?? '-'}`);
    }
    console.log(JSON.stringify(counts), `max ${Math.max(...ms).toFixed(1)} ms`);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
