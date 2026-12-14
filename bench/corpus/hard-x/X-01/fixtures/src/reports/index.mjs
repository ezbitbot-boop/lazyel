import { StoreError } from '../store/errors.mjs';
import { auditTrail } from './audit.mjs';
import { lowStock } from './lowstock.mjs';
import { summary } from './summary.mjs';

// Report registry: looked up by name at runtime (CLI and library callers).
export const reports = {
  summary,
  'low-stock': lowStock,
  audit: auditTrail,
};

export function runReport(name, store, options, cb) {
  const fn = Object.hasOwn(reports, name) ? reports[name] : null;
  if (!fn) return setImmediate(() => cb(new StoreError('UNKNOWN_REPORT', `unknown report: ${name}`)));
  fn(store, options ?? {}, cb);
}
