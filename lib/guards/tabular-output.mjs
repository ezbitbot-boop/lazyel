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

// Only complete rectangular output. Never infer cells from wrapped text.
export function tableRows({ output, separator }, deadline) {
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

// A jq projection provides the column names missing from @csv and @tsv
// output. Accept only direct field projections, not computed expressions,
// nested shell pipelines, flags that change framing, or truncated rows.
export function projectedTable({ parsed, stdout, exit }, deadline) {
  if (exit !== 0 || parsed?.length !== 1 || !stdout || stdout.length > 256 * 1024) return;
  const [tool, raw, filter, file, extra] = parsed[0].argv;
  if (!/(?:^|\/)jq(?:\.exe)?$/i.test(tool) || !/^(?:-r|--raw-output)$/.test(raw) || !file || extra || filter.length > 4096) return;
  const match = /^\s*(?:\.\[\]\s*\|\s*)?(?:select\(\.(\w+)\s*\|\s*contains\("([^"\\]{1,128})"\)\)\s*\|\s*)?\[([.\w,\s]+)\]\s*\|\s*@(csv|tsv)\s*$/.exec(filter);
  if (!match) return;
  const fields = match[3].split(',').map(s => s.trim());
  if (!fields.every(s => /^\.[a-z_]\w{0,63}$/i.test(s))) return;
  const separator = match[4] === 'csv' ? ',' : '\t';
  const output = stdout.replace(/\r?\n$/, '').split(/\r?\n/);
  if (output.length > 4096 || (separator === '\t' && stdout.includes('\\'))) return;
  output.unshift(fields.map(s => s.slice(1)).join(separator));
  const data = tableRows({ output, separator }, deadline);
  if (data) return { ...data, filter: match[1]?.toLowerCase(), term: match[2] };
}
