// The last options.limit (default 10) audit entries, oldest first, each as
// { seq, ...entry }.
export async function auditTrail(store, options) {
  const limit = options?.limit ?? 10;
  const keys = await store.keys('audit:');
  const recent = limit > 0 ? keys.slice(-limit) : [];
  const out = [];
  for (const key of recent) {
    const entry = await store.get(key);
    out.push({ seq: Number(key.slice(6)), ...entry });
  }
  return out;
}
