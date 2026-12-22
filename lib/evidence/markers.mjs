// The markers a report line carries (docs/evidence-markers.md §4.1), read into names and values.

import { text } from './values.mjs';

// `[fact a=b c="d e"]` → { type, fields: Map<name, string[]>, start, end } or { error }.
export function markersIn(line) {
  const out = [];
  const re = /\[(fact-table|fact|verdict)(?=[\s\]])/g;
  for (let m; (m = re.exec(line));) {
    let i = m.index + m[0].length;
    const fields = new Map();
    let error = null;
    for (;;) {
      while (line[i] === ' ' || line[i] === '\t') i += 1;
      if (line[i] === ']') { i += 1; break; }
      const name = /^[A-Za-z][\w-]*/.exec(line.slice(i))?.[0];
      if (!name || line[i + name.length] !== '=') { error = 'syntax'; break; }
      i += name.length + 1;
      let value = '';
      if (line[i] === '"') {
        let j = i + 1;
        for (; j < line.length && line[j] !== '"'; j += 1) { if (line[j] === '\\' && j + 1 < line.length) j += 1; value += line[j]; }
        if (j >= line.length) { error = 'syntax'; break; }
        i = j + 1;
      } else {
        // `key=name:"Offset Time Original"`: the quotes may stand around a part of the value.
        const rest = line.slice(i);
        const bare = /^(?:[^\s\]"]*[:=~<>]"(?:[^"\\]|\\.)*")+(?=[\s\]])/.exec(rest)?.[0] ?? /^[^\s\]]+/.exec(rest)?.[0] ?? '';
        if (!bare) { error = 'syntax'; break; }
        value = /[:=~<>]"[^"]*"/.test(bare) ? bare.replace(/"((?:[^"\\]|\\.)*)"/g, (_, inner) => inner.replace(/\\(.)/g, '$1')) : bare;
        i += bare.length;
      }
      if (!fields.has(name)) fields.set(name, []);
      fields.get(name).push(value);
    }
    out.push({ type: m[1], fields, start: m.index, end: error ? line.length : i, error });
    re.lastIndex = Math.max(re.lastIndex, i);
  }
  return out;
}

export const one = (marker, name) => marker.fields.get(name)?.[0];
export const CONDITION = /^(.+?)(>=|<=|!=|=|~|>|<)(.*)$/su;

export function condition(textual) {
  const m = CONDITION.exec(textual);
  return m ? { field: m[1].trim(), op: m[2], value: m[3].trim(), text: `${m[1].trim()}${m[2]}${m[3].trim()}` } : null;
}
// The same column however it is written: quoted, bracketed, spaced, or under its table's name.
export const columnKey = (name) => name.replace(/["`[\]\s]/g, '').toLowerCase();
