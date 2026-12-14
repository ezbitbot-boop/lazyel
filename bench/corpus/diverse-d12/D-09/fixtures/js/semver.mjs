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
export function compareSemver(a, b) {
  throw new Error('not implemented');
}
