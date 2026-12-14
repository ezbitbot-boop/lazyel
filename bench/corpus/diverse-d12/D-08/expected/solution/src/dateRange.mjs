const DAY_MS = 24 * 60 * 60 * 1000;

// Parse to a UTC timestamp so local DST rules never affect day arithmetic.
function parseIso(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new TypeError(`expected YYYY-MM-DD, got ${iso}`);
  const [, y, m, d] = match.map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatIso(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

// Signed number of calendar days from isoA to isoB.
export function daysBetween(isoA, isoB) {
  return Math.round((parseIso(isoB) - parseIso(isoA)) / DAY_MS);
}

// Every date from isoA to isoB inclusive; [] when isoA is after isoB.
export function eachDay(isoA, isoB) {
  const end = parseIso(isoB);
  const out = [];
  for (let t = parseIso(isoA); t <= end; t += DAY_MS) {
    out.push(formatIso(t));
  }
  return out;
}
