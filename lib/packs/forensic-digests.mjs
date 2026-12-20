// Only scalar extractions and self-identifying checksum rows. Never infer a file
// type from its suffix or associate positional lines of a multi-file dump.
const HASH = /\b(?:md5|sha[- ]?(?:1|224|256|384|512))\b/i;
const algorithm = name => name.toLowerCase().replace(/[- ]/, '');
const scalar = text => text.trim().replace(/[.]$/, '').replace(/^[“"‘']|[”"’']$/g, '');

function digestAlgorithm(tool, args) {
  if (tool === 'shasum') {
    const bits = /(?:^|\s)(?:-a\s*|--algorithm[= ])(1|224|256|384|512)\b/.exec(args);
    return `sha${bits?.[1] ?? '1'}`;
  }
  return /^(md5|sha(?:1|224|256|384|512))sum$/.exec(tool)?.[1];
}

function extraction(tool, args) {
  if (tool === 'file' && args.includes('--mime-type')) return 'mime';
  if (tool === 'file-type') return 'signature';
  if (tool === 'magick' || tool === 'identify') {
    const axis = /(?:^|\s)-format\s+['"]?%([wh])['"]?$/.exec(args)?.[1];
    if (axis) return axis === 'w' ? 'width' : 'height';
  }
  let field;
  if (tool === 'exiftool') field = /^-s3\s+-([\w:-]+)$/i.exec(args)?.[1];
  if (tool === 'ffprobe' && /\b(?:nk=1|csv=p=0)\b/.test(args)) {
    field = /(?:^|\s)-show_entries\s+(?:\w+)=([\w:-]+)(?=\s|$)/.exec(args)?.[1];
  }
  if (!field) return;
  const key = field.toLowerCase();
  return /^(?:pagecount|width|height)$/.test(key) ? key : `tag:${key}`;
}

export function recordExtractions(commands, put, deadline) {
  for (const { command, stdout, exit } of commands) {
    if (Date.now() > deadline) return;
    if (command.length > 4096 || stdout.length > 262144 || /[;&|<>`$\n]/.test(command)) continue;
    const invocation = /^(?:\S*\/)?([\w-]+)\s+(.+)$/.exec(command.trim());
    if (!invocation) continue;
    const [, tool, args] = invocation;
    const hash = digestAlgorithm(tool, args);
    if (hash) {
      const check = /(?:^|\s)(?:-c|--check)(?:\s|$)/.test(args);
      for (const row of stdout.split('\n')) {
        if (Date.now() > deadline) return;
        if (row.length > 4096) continue;
        if (check) {
          // A failed manifest check still reports per-file outcomes.
          const status = /^(.+):\s*(OK|FAILED)\s*$/.exec(row);
          if (status) put(status[1], 'manifest', status[2]);
        } else {
          const sum = /^([a-f0-9]{32,128}) [ *](.+?)\s*$/i.exec(row);
          if (sum) put(sum[2], `digest:${hash}`, sum[1].toLowerCase());
        }
      }
      continue;
    }
    if (exit !== 0 && (exit !== undefined || !stdout.trim())) continue;
    const target = /(?:^|\s)(?:"([^"]+)"|'([^']+)'|([^\s'"]+))$/.exec(args);
    if (!target) continue;
    const file = target[1] ?? target[2] ?? target[3];
    const key = extraction(tool, args.slice(0, target.index));
    if (!key || file.startsWith('-')) continue;
    let value = stdout.trim();
    if (value.length > 4096 || /[\r\n]/.test(value)) continue;
    if (key === 'signature' || key === 'mime') {
      if (value.startsWith(`${file}:`)) value = value.slice(file.length + 1).trim();
      if (!/^[\w.+/-]+$/.test(value)) continue;
      value = value.toLowerCase();
    }
    put(file, key, value);
  }
}

function comparison(text) {
  if (/불일치|다르|다른|같지\s*않|일치하지\s*않|\b(?:mismatch|differ(?:ent|s)?|do(?:es)? not match)\b/i.test(text)) return false;
  if (/(?:일치|같다|동일)|\b(?:match(?:es)?|identical|equal)\b/i.test(text)) return true;
}

function measurement(text) {
  if (/페이지\s*수|\bpage\s*count\b/i.test(text)) return 'pagecount';
  if (/너비|가로\s*(?:길이|해상도)|\bwidth\b/i.test(text)) return 'width';
  if (/높이|세로\s*(?:길이|해상도)|\bheight\b/i.test(text)) return 'height';
}

// An empty, successful scalar query means no value was printed, not that
// the tag is necessarily absent from the underlying file.
function tagMismatch(text, tag, observed) {
  const at = text.toLowerCase().indexOf(tag);
  if (at < 0 || /[\w:]/.test(text[at - 1] ?? '') || /\w/.test(text[at + tag.length] ?? '')) return false;
  const tail = text.slice(at + tag.length).trim();
  if (/^(?:값[이가은는]?\s*)?(?:출력|표시)/.test(tail)) {
    if (/되지\s*않|안\s*됨|없/.test(tail)) return observed !== '';
    if (/되었|됐다|됨/.test(tail)) return observed === '';
  }
  const field = /^[:=]\s*(.+)$/.exec(tail);
  if (field) return scalar(field[1]) !== observed;
  if (/exiftool|ffprobe/i.test(text)) {
    const quote = /[“"‘']([^”"’']+)[”"’']/.exec(tail);
    if (quote) return quote[1] !== observed;
  }
  return false;
}

export function extractionMismatch(records, text, header, deadline) {
  const hash = (text.match(HASH) ?? header.match(HASH))?.[0];
  if (hash) {
    const key = `digest:${algorithm(hash)}`;
    const a = records[0].get(key);
    if (a && records.length === 2) {
      const b = records[1].get(key), same = comparison(text);
      if (b && same !== undefined && (a === b) !== same) return 'digest-comparison';
    } else if (a) {
      const reported = /\b[a-f0-9]{32,128}\b/i.exec(text)?.[0];
      if (reported && a !== reported.toLowerCase()) return 'file-digest';
    }
  }
  if (records.length !== 1) return;
  const [facts] = records;
  const status = /:\s*(OK|FAILED)\b/.exec(text)?.[1];
  if (status && facts.get('manifest') && status !== facts.get('manifest')) return 'checksum-status';
  const signature = /(?:시그니처|signature|file[- ]type)[^:：=]{0,32}[:：=]\s*([\w+-]+)/i.exec(text)?.[1];
  if (signature && facts.get('signature') && signature.toLowerCase() !== facts.get('signature')) return 'file-signature';
  if (facts.get('mime') && /\b(?:file|mime)\b/i.test(text)) {
    const type = /\b(?:application|image|audio|video|font|text|message|model)\/[\w.+-]*[\w+-]/i.exec(text)?.[0];
    if (type && type.toLowerCase() !== facts.get('mime')) return 'file-mime';
  }
  const labels = header ? header.split('|') : [text];
  const values = header ? text.split('|') : [text];
  for (const [i, label] of labels.entries()) {
    const dimension = measurement(label);
    if (!dimension || !/^\d+$/.test(facts.get(dimension))) continue;
    const size = /(?:^|[:=]\s*)(\d+)\s*(?:px|쪽|pages?\b|$)/i.exec(values[i]?.trim() ?? '');
    if (size && Number(size[1]) !== Number(facts.get(dimension))) return 'file-dimension';
  }
  for (const [key, observed] of facts) {
    if (Date.now() > deadline) return;
    if (key.startsWith('tag:') && observed != null && tagMismatch(text, key.slice(4), observed)) return 'metadata-field';
  }
}
