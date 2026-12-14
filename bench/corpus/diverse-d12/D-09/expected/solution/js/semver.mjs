/**
 * Compare two semantic version strings `MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]` by SemVer 2.0.0 precedence.
 * Return -1 if a < b, 0 if they have equal precedence, 1 if a > b.
 * - MAJOR, MINOR, PATCH compare numerically (1.10.0 > 1.9.0).
 * - A version with a prerelease is lower than the same version without one (1.0.0-rc.1 < 1.0.0).
 * - Prerelease identifiers (split on '.') are compared left to right:
 *   numeric identifiers compare numerically, alphanumeric ones compare in ASCII order,
 *   a numeric identifier is always lower than an alphanumeric one,
 *   and if all compared identifiers are equal the shorter list is lower.
 * - Build metadata (after '+') is ignored: 1.0.0+a equals 1.0.0+b.
 *
 * Example ordering: 1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-alpha.beta < 1.0.0-beta < 1.0.0-beta.2
 *                   < 1.0.0-beta.11 < 1.0.0-rc.1 < 1.0.0
 */
function parse(version) {
  const noBuild = version.split('+')[0];
  const dash = noBuild.indexOf('-');
  const core = dash === -1 ? noBuild : noBuild.slice(0, dash);
  const pre = dash === -1 ? [] : noBuild.slice(dash + 1).split('.');
  return { core: core.split('.').map(Number), pre };
}

const sign = (n) => (n < 0 ? -1 : n > 0 ? 1 : 0);
const isNum = (id) => /^[0-9]+$/.test(id);

function compareIdent(x, y) {
  const nx = isNum(x);
  const ny = isNum(y);
  if (nx && ny) return sign(Number(x) - Number(y));
  if (nx) return -1;
  if (ny) return 1;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function compareSemver(a, b) {
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa.core[i] !== pb.core[i]) return sign(pa.core[i] - pb.core[i]);
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const n = Math.min(pa.pre.length, pb.pre.length);
  for (let i = 0; i < n; i += 1) {
    const c = compareIdent(pa.pre[i], pb.pre[i]);
    if (c !== 0) return c;
  }
  return sign(pa.pre.length - pb.pre.length);
}
