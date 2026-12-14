const DAY_MS = 24 * 60 * 60 * 1000;

function parseIso(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new TypeError(`expected YYYY-MM-DD, got ${iso}`);
  const [, y, m, d] = match.map(Number);
  return new Date(y, m - 1, d);
}

function formatIso(date) {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Signed number of calendar days from isoA to isoB.
export function daysBetween(isoA, isoB) {
  return Math.floor((parseIso(isoB) - parseIso(isoA)) / DAY_MS);
}

// Every date from isoA to isoB inclusive; [] when isoA is after isoB.
export function eachDay(isoA, isoB) {
  const end = parseIso(isoB);
  const out = [];
  for (let t = parseIso(isoA); t <= end; t = new Date(t.getTime() + DAY_MS)) {
    out.push(formatIso(t));
  }
  return out;
}
