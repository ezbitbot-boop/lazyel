// Compare explicit fields in a tool's storage summary. Free space, fragments
// and archived flags are not evidence that a particular row was deleted.
function fields(sources) {
  const values = new Map();
  const remember = (name, value) => values.set(name, values.has(name) && values.get(name) !== value ? null : value);
  for (const { text } of sources) {
    if (!/\b(?:realm|plist|wal|freelist|unallocated)\b|미할당\s*영역/i.test(text)) continue;
    const isRealm = /\brealm\b/i.test(text), isPlist = /\bplist\b/i.test(text);
    const store = /\b(?:wal|freelist|unallocated)\b|미할당\s*영역/i.exec(text)?.[0].toLowerCase();
    for (const raw of text.split('\n', 4096)) {
      const kv = /^(?:plist\s+)?([\w가-힣 ]{1,40}?)\s*[:：=]\s*([^\s].{0,90})$/i.exec(raw.trim());
      if (!kv) continue;
      const key = kv[1].toLowerCase(), value = kv[2].trim();
      if (isRealm && /^(?:class|primarykey|objects)$/.test(key)) remember(key, value);
      if (isPlist) remember(`plist:${key}`, value);
      if (store && /삭제\s*여부|deletion status/i.test(key)) remember(store, value);
    }
  }
  return values;
}

function assertion(text, values) {
  if (/미확인|하지 않|불명|[?？]\s*$/.test(text)) return;
  const label = /^(?:[-*]\s*)?(.{1,120}?)(?:[：:]\s*|[은는]\s+)([\w가-힣.-]+)$/i.exec(text.trim().replace(/[.]$/, '').replace(/(?:입니다|이다)$/, ''));
  if (!label) return;
  const [, subject, value] = label;
  const className = values.get('class');
  if (className && (/\brealm\b/i.test(subject) || subject.includes(className))) {
    if (/클래스|\bclass\b/i.test(subject)) return ['class', value];
    if (/기본\s*키|primary\s*key/i.test(subject)) return ['primarykey', value];
    if (/객체\s*수|\bobjects?\b/i.test(subject)) return ['objects', value.replace(/개$/, '')];
  }
  if (/plist.+(?:형식|format)/i.test(subject)) return ['plist:format', value];
  if (/새로고침\s*간격|refresh interval/i.test(subject) && /^\d+(?:초|s)$/.test(value)) return ['plist:refreshseconds', value.slice(0, -1)];
  if (/^\w+$/.test(subject)) return [`plist:${subject.toLowerCase()}`, value];
}

export function storeFindings({ sources, lines, deadline }) {
  const values = fields(sources);
  if (!values.size) return [];
  const findings = [];
  for (const [i, text] of lines.entries()) {
    if (Date.now() > deadline) break;
    const [key, reported] = assertion(text, values) ?? [];
    const expected = values.get(key);
    const storage = /\b(?:wal|freelist|unallocated)\b|미할당\s*영역/i.exec(text)?.[0].toLowerCase();
    const uncertain = /판정\s*불가|미확인|unknown/i.test(values.get(storage) ?? '');
    const unsupported = uncertain && /삭제\s*(?:확인|확정|되었)|confirmed deleted/i.test(text) && !/불가|못|않|[?？]/.test(text);
    if (unsupported || (expected && expected !== reported)) findings.push({ line: i + 1, rule: 'store-field' });
  }
  return findings;
}
