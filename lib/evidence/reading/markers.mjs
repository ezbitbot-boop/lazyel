// What a marker says, by name (docs/evidence-markers.md §4.1).

export const one = (marker, name) => marker.fields.get(name)?.[0];
const CONDITION = /^(.+?)(>=|<=|!=|=|~|>|<)(.*)$/su;

export function condition(textual) {
  const m = CONDITION.exec(textual);
  return m ? { field: m[1].trim(), op: m[2], value: m[3].trim(), text: `${m[1].trim()}${m[2]}${m[3].trim()}` } : null;
}
// The same column however it is written: quoted, bracketed, spaced, or under its table's name.
export const columnKey = (name) => name.replace(/["`[\]\s]/g, '').toLowerCase();

// `latency_min` beside `latency_max` is the least of each row, not minutes.
export const leastOf = (field, tables) => /(?:^|_)min$/i.test(field ?? '') && (tables ?? []).some((t) => (t.header ?? []).some((h) => h.toLowerCase() === field.toLowerCase().replace(/min$/, 'max')));
