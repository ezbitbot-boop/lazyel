// Trusted built-in checks only. An add-on selects a group; it cannot load a
// module, replace a core rule, or provide a callback that removes a finding.
import { clockFindings } from './forensic-clocks.mjs';
import { integrityFindings } from './forensic-integrity.mjs';
import { storeFindings } from './forensic-store.mjs';

const groups = new Map([['forensic', [clockFindings, integrityFindings, storeFindings]]]);
export const evidencePacks = [...groups.keys()];
export function packChecks(names) {
  return [...new Set(names)].flatMap(name => groups.get(name) ?? []);
}
