function cells(line, separator) {
  if (separator !== ',' || !line.includes('"')) return line.split(separator);
  const fields = [], csv = /(?:"((?:[^"]|"")*)"|([^,"]*))(,|$)/y;
  while (true) {
    const match = csv.exec(line);
    if (!match) return;
    fields.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'));
    if (!match[3]) return fields;
  }
}

// SQLite -json returns a single array of records. Preserve the same scalar
// and rectangularity requirements as delimited results, including key order.
function jsonTable(text, deadline) {
  let records;
  try { records = JSON.parse(text); } catch { return; }
  if (!Array.isArray(records) || !records.length || records.length > 4096) return;
  const rows = [];
  let names;
  for (const record of records) {
    if (Date.now() > deadline || !record || typeof record !== 'object' || Array.isArray(record)) return;
    const keys = Object.keys(record);
    names ??= keys.map(key => key.toLowerCase());
    if (!keys.length || keys.length > 64 || keys.length !== names.length) return;
    const row = Object.create(null);
    for (const [i, key] of keys.entries()) {
      const value = record[key];
      if (key.toLowerCase() !== names[i] || names[i] in row ||
          !(Number.isSafeInteger(value) || (typeof value === 'string' && value.length <= 4096))) return;
      row[names[i]] = String(value);
    }
    rows.push(row);
  }
  return { names, rows };
}

// Only complete rectangular output. Never infer cells from wrapped text.
export function tableRows({ output, separator, json }, deadline) {
  if (json !== undefined) return jsonTable(json, deadline);
  if (output.length < 2 || output.length > 4097 || output[0].length > 4096) return;
  const names = cells(output[0].toLowerCase(), separator);
  if (!names || names.length > 64 || names.includes('') || new Set(names).size !== names.length) return;
  const rows = [];
  for (let i = 1; i < output.length; i++) {
    if (Date.now() > deadline || output[i].length > 4096 || output[i] === output[0]) return;
    const values = cells(output[i], separator);
    if (values?.length !== names.length) return;
    const row = Object.create(null);
    for (let k = 0; k < names.length; k++) row[names[k]] = values[k];
    rows.push(row);
  }
  return { names, rows };
}

// jq prints one JSON value per result, not an enclosing list. A literal
// newline cannot occur within a JSON string. Reject nested and unsafe cells.
function projectedArrays(names, stdout, deadline) {
  if (names.length > 64 || new Set(names).size !== names.length) return;
  const rows = [];
  for (const block of stdout.trim().split(/(?<=\])[ \t]*\r?\n[ \t]*(?=\[)/)) {
    if (Date.now() > deadline || block.length > 4096 || rows.length >= 4096) return;
    let values;
    try { values = JSON.parse(block); } catch { return; }
    if (!Array.isArray(values) || values.length !== names.length) return;
    const row = Object.create(null);
    for (const [i, value] of values.entries()) {
      if (typeof value !== 'string' && !Number.isSafeInteger(value)) return;
      row[names[i]] = String(value);
    }
    rows.push(row);
  }
  return { names, rows };
}

// A jq projection provides the column names missing from @csv and @tsv
// output. Accept only direct field projections, not computed expressions,
// nested shell pipelines, flags that change framing, or truncated rows.
export function projectedTable({ parsed, stdout, exit }, deadline) {
  if (exit !== 0 || parsed?.length !== 1 || !stdout || stdout.length > 256 * 1024) return;
  const argv = parsed[0].argv;
  const [tool, ...args] = argv[0] === '&' ? argv.slice(1) : argv;
  if (!tool || !/(?:^|[\\/])jq(?:\.exe)?$/i.test(tool) || parsed[0].redirs?.length) return;
  const raw = /^(?:-r|--raw-output)$/.test(args[0]);
  if (raw) args.shift();
  const [filter, file] = args;
  if (args.length !== 2 || !file || filter.length > 4096) return;
  const match = /^\s*(?:\.(?:[a-zA-Z_]\w*)?\[\]\s*\|\s*)?(?:select\(\.(\w+)\s*\|\s*contains\("([^"\\]{1,128})"\)\)\s*\|\s*)?\[([.\w,\s]+)\](?:\s*\|\s*@(csv|tsv))?\s*$/.exec(filter);
  if (!match) return;
  const fields = match[3].split(',').map(s => s.trim());
  if (!fields.every(s => /^\.[a-z_]\w{0,63}$/i.test(s))) return;
  if (!match[4]) {
    if (match[1]) return;
    return projectedArrays(fields.map(s => s.slice(1).toLowerCase()), stdout, deadline);
  }
  if (!raw) return;
  const separator = match[4] === 'csv' ? ',' : '\t';
  const output = stdout.replace(/\r?\n$/, '').split(/\r?\n/);
  if (output.length > 4096 || (separator === '\t' && stdout.includes('\\'))) return;
  output.unshift(fields.map(s => s.slice(1)).join(separator));
  const data = tableRows({ output, separator }, deadline);
  if (data) return { ...data, filter: match[1]?.toLowerCase(), term: match[2] };
}
