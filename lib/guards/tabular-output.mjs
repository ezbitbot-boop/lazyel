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
