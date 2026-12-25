import { readCommand } from '../evidence/commands.mjs';
import { outputTables } from '../evidence/records.mjs';

// Index only values with an identifiable subject and field. Never infer
// file type from a suffix or assign a multi-file dump to its final path.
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

const TAGS = new Map(Object.entries({
  imagewidth: 'width', imageheight: 'height', filesize: 'size', duration: 'duration',
  width: 'width', height: 'height', pixelxdimension: 'width', pixelydimension: 'height',
  datetime: 'time:modified',
  datetimeoriginal: 'time:captured', createdate: 'time:created', creationtime: 'time:created',
  modifydate: 'time:modified', filemodifydate: 'time:modified', modify: 'time:modified',
  birth: 'time:created', access: 'time:accessed', fileaccessdate: 'time:accessed',
}));

function namedOutput(tool, options, stdout, save) {
  function field(name, raw) {
    if (typeof raw !== 'string' && typeof raw !== 'number') return;
    const tag = name.toLowerCase().replace(/^tag:/, '').replace(/[ /_-]/g, '');
    const key = TAGS.get(tag) ?? (/^[a-z][a-z0-9]{0,48}$/.test(tag) ? `tag:${tag}` : null);
    if (!key) return;
    let value = String(raw).trim();
    if (key.startsWith('time:')) value = value.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2');
    if (tag === 'size' || key === 'size') {
      const n = /^(\d+)(?:\s+bytes?\b|\s+Blocks:|$)/i.exec(value);
      if (n) save('size', n[1]);
    } else save(key, value);
  }
  if (tool === 'stat') {
    const format = [...options.matchAll(/%([sYXYZWzmBa])/g)];
    const values = stdout.trim().split(/\s+/);
    if (format.length && format.length === values.length && values.every(v => /^\d{1,16}$/.test(v))) {
      // GNU's `%a` is the permissions; BSD's, behind `-f`, the time of the last access.
      const names = /(?:^|\s)(?:-c|--format|--printf)/.test(options) ? { s: 'size', Y: 'modified', X: 'accessed', W: 'created' } : { z: 'size', m: 'modified', a: 'accessed', B: 'created' };
      for (const [i, [, token]] of format.entries()) {
        const key = names[token];
        if (key === 'size') save(key, values[i]);
        else if (key && +values[i] > 0 && +values[i] < 8640000000000) save(`time:${key}`, new Date(+values[i] * 1000).toISOString());
      }
      return;
    }
  }
  if (/^\s*(?:\{|\[\s*\{)/.test(stdout)) {
    try {
      const data = JSON.parse(stdout);
      const root = Array.isArray(data) ? data.length === 1 && data[0] : data;
      for (const obj of [root, root?.format, root?.format?.tags, root?.tags, root?.streams?.length === 1 && root.streams[0]]) {
        if (obj && typeof obj === 'object') for (const [name, value] of Object.entries(obj)) field(name, value);
      }
    } catch { /* an incomplete result carries no fields */ }
    return;
  }
  for (const line of stdout.split(/\r?\n/, 1024)) {
    if (tool === 'exiv2') {
      const tag = /^Exif\.\w+\.(\w+)\s+\w+\s+\d+\s+(.{1,1024})$/.exec(line);
      if (tag) field(tag[1], tag[2]);
      continue;
    }
    const m = /^\s*((?:TAG:)?[\w /-]{1,64})\s*[:=]\s*(.{1,1024})$/.exec(line);
    if (m) field(m[1].trim(), m[2]);
  }
}

// Bind each displayed path to a single literal operand, not to the row's position.
function powerShellHashes(command, stdout, put, deadline) {
  const { grade, hint, operands, writes } = readCommand(command);
  if (grade !== 'primary' || writes.length || !(hint.digest || hint.certutilFiles) || operands.length > 128) return;
  const normalize = p => p.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
  const names = operands.map(path => ({ path, key: normalize(path) }));
  const sizes = { md5: 32, sha1: 40, sha224: 56, sha256: 64, sha384: 96, sha512: 128 };
  const matched = new Set();
  for (const table of outputTables(stdout, hint)) {
    if (table.truncatedTable || table.cutColumns?.has('Path')) continue;
    for (const { fields: { digest, algo, file } } of table.rows) {
      if (Date.now() > deadline) return;
      if (!file || !algo || !digest || sizes[algo] !== digest.length || !/^[a-f\d]+$/i.test(digest)) continue;
      const key = normalize(file);
      const targets = names.filter(p => p.key === key || !/^(?:[a-z]:\/|\/)/.test(p.key) && key.endsWith(`/${p.key}`));
      if (targets.length !== 1) continue;
      put(targets[0].path, `digest:${algo}`, digest.toLowerCase());
      matched.add(targets[0].path);
    }
  }
  if (matched.size > 1) for (const path of matched) put(path, 'inspected', true);
}

export function recordExtractions(commands, put, deadline) {
  for (const { command, stdout, exit } of commands) {
    if (Date.now() > deadline) return;
    if (command.length > 4096 || stdout.length > 262144) continue;
    if (exit === 0 && /\b(?:Get-FileHash|certutil)\b/i.test(command)) powerShellHashes(command, stdout, put, deadline);
    const text = command.trim().replace(/^&\s+/, '');
    if (/[;&|<>`$\n]/.test(text)) continue;
    const invocation = /^(?:"([^"]+)"|'([^']+)'|(\S+))\s+(.+)$/.exec(text);
    if (!invocation) continue;
    const tool = (invocation[1] ?? invocation[2] ?? invocation[3]).split(/[\\/]/).pop().replace(/\.exe$/i, '');
    const args = invocation[4];
    if (exit === 0 && tool === 'wc' && /^-c\s/.test(args)) {
      const names = new Set(args.split(/\s+/).slice(1));
      for (const row of stdout.split(/\r?\n/)) {
        if (Date.now() > deadline) return;
        const size = /^\s*(\d{1,15})\s+(\S+)$/.exec(row);
        if (size && names.has(size[2]) && size[2] !== 'total') put(size[2], 'size', size[1]);
      }
      continue;
    }
    if (exit === 0 && tool === 'openssl' && /^dgst\s/.test(args)) {
      const options = args.split(/\s+/).slice(1);
      if (options.some(s => s.startsWith('-') && !/^-(?:md5|sha(?:1|224|256|384|512))$/i.test(s))) continue;
      for (const line of stdout.split(/\r?\n/)) {
        if (Date.now() > deadline) return;
        const sum = /^(MD5|SHA-?1|SHA2?-(?:224|256|384|512)|SHA(?:224|256|384|512))\((.+)\)=\s*([a-f\d]+)$/i.exec(line);
        if (!sum || !options.includes(sum[2])) continue;
        const alg = algorithm(sum[1].replace(/^sha2-/i, 'sha'));
        const bits = alg === 'md5' ? 128 : alg === 'sha1' ? 160 : Number(alg.slice(3));
        if (sum[3].length * 4 === bits) put(sum[2], `digest:${alg}`, sum[3].toLowerCase());
      }
      continue;
    }
    if (tool === 'ls' && exit === 0 && /(?:^|\s)-[A-Za-z]*l[A-Za-z]*(?:\s|$)/.test(args)) {
      // Only regular files with an unscaled byte column. The next fields
      // are a date and clock/year, not another candidate for the size.
      for (const row of stdout.split(/\r?\n/)) {
        if (Date.now() > deadline) return;
        const entry = /^-[rwxstST-]{9}[+@.]?\s+\d+\s+\S+\s+\S+\s+(\d+)\s+((?:[a-zA-Z]{3}|\d{1,2}월)\s+\d{1,2}|\d{4}-\d\d-\d\d)\s+(\d\d?:\d\d(?::\d\d)?|\d{4})\s+(.+)$/.exec(row);
        if (!entry) continue;
        put(entry[4], 'size', entry[1]);
        if (entry[3].includes(':') && !/(?:^|\s)-\w*[uc]/.test(args)) {
          put(entry[4], 'mtime-display', `${entry[2]} ${entry[3]}`);
        }
      }
      continue;
    }
    const hash = digestAlgorithm(tool, args);
    if (hash) {
      const check = /(?:^|\s)(?:-c|--check)(?:\s|$)/.test(args);
      let first;
      for (const row of stdout.split('\n')) {
        if (Date.now() > deadline) return;
        if (row.length > 4096) continue;
        if (check) {
          // A failed manifest check still reports per-file outcomes.
          const status = /^(.+):\s*(OK|FAILED)\s*$/.exec(row);
          if (status) put(status[1], 'manifest', status[2]);
        } else {
          const sum = /^([a-f0-9]{32,128})\s+\*?(.+?)\s*$/i.exec(row);
          if (!sum) continue;
          const path = sum[2];
          put(path, `digest:${hash}`, sum[1].toLowerCase());
          // Comparing files counts as inspection, not as proof of authenticity.
          if (exit === 0 && first && path !== first) {
            put(first, 'inspected', true);
            put(path, 'inspected', true);
          }
          first ??= path;
        }
      }
      continue;
    }
    if (exit !== 0 && (exit !== undefined || !stdout.trim())) continue;
    const target = /(?:^|\s)(?:"([^"]+)"|'([^']+)'|([^\s'"]+))$/.exec(args);
    if (!target) continue;
    const file = target[1] ?? target[2] ?? target[3];
    if (exit === 0 && tool === 'exiv2' && args.slice(0, target.index).trim() === '-pt') {
      namedOutput(tool, '', stdout, (name, value) => put(file, name, value));
    }
    if (exit === 0 && tool === 'ffprobe' && /^\[(?:STREAM|FORMAT)\]/.test(stdout) && /\[\/FORMAT\]\s*$/.test(stdout)
        && !/truncated|output clipped|생략/i.test(stdout) && stdout.split('\n', 1025).length <= 1024) {
      put(file, 'probe-list', true);
    }
    if (/^(?:exiftool|ffprobe|pdfinfo|pdfsig|mutool|qpdf|mediainfo|identify|strings)$/.test(tool) &&
        exit === 0 && !file.startsWith('-') && stdout.trim() && !/^========/m.test(stdout)) {
      if (tool === 'exiftool') put(file, 'exif-inspected', true);
      put(file, 'inspected', true);
      // Only a complete, unfiltered field listing can contradict a
      // positive assertion about a missing tag.
      if (tool === 'exiftool' && /^(?:-(?:j|json)\s*)?$/i.test(args.slice(0, target.index).trim()) &&
          !/truncated|output clipped|생략/i.test(stdout) && (/^File Name\s*:/m.test(stdout) ||
            (/^\s*\[\s*\{/.test(stdout) && /"SourceFile"\s*:/.test(stdout) && /\}\s*\]\s*$/.test(stdout)))) {
        put(file, 'exif-list', true);
      }
    }
    if (/^(?:exiftool|ffprobe|stat)$/.test(tool) && !file.startsWith('-') && !/^========/m.test(stdout)) {
      namedOutput(tool, args.slice(0, target.index), stdout, (name, value) => put(file, name, value));
    }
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
  // `다르지 않다`, `불일치 없음`, `do not differ`
  if (/(?:다르|불일치하)지[는도]?\s*않|다를\s*바\s*없|(?:다른\s*(?:점|곳)|차이|불일치)[이가은는]?\s*없|\b(?:(?:do(?:es)?|did) not|(?:do|does|did)n't)\s+differ\b|\bnot\s+different\b|\bno\s+mismatch(?:es)?\b/i.test(text)) return true;
  if (/불일치|다르|다른|다릅|같지\s*않|일치하지\s*않|\b(?:mismatch|differ(?:ent|s)?|do(?:es)? not match)\b/i.test(text)) return false;
  if (/(?:일치|같다|같습니다|동일)|\b(?:match(?:es)?|identical|equal)\b/i.test(text)) return true;
}

// The visible ends corroborate the transcription, not equality. Compare
// the complete values from the same algorithm, in named subject order.
export function digestPairCheck(files, paths, text) {
  const shortened = /…|\.\.\./.test(text);
  // A claim of actually comparing digests requires a digest observation
  // for both files. Equal byte lengths cannot substitute for an execution.
  if (files.size === 2 && paths.length !== 1 && !/[?？]|않|못|여부|미확인|해야|필요|\b(?:not|didn't|cannot|whether)\b/i.test(text) &&
      /(?:해시|sha-?\d+|md5|hash(?:es)?|digests?)/i.test(text) &&
      /(?:비교|대조)(?:해(?:\s|서)|했|하였)|\bcompared\b/i.test(text) &&
      [...files.values()].every(file => file.has('size') && ![...file.keys()].some(k => k.startsWith('digest:')))) {
    return { rule: 'unperformed-check' };
  }
  let same;
  if (!shortened) {
    const predicate = /(?:해시(?:값)?|\b(?:hash(?:es)?|checksums?|digests?)\b|sha-?\d+|md5)(?:\s*(?:계산|측정|산출)?값)?[이가은는도]?\s*(?:서로\s*)?([^,.!?;]{1,48})/i.exec(text)?.[1];
    if (/하는지|한지|여부|한다면|확인하지\s*못|단정할\s*수\s*없|\b(?:if|whether|cannot|unverified)\b/i.test(text)) return;
    if (predicate && /^(?:불?일치|동일|(?:똑)?같|다르|다릅|다른|(?:are\s+)?(?:identical|equal|different)|(?:do(?:es)? not )?match|differ)/i.test(predicate)) {
      same = comparison(predicate);
    } else if (/(?:내용|파일)(?:까지|[이가은는])\s*(?:완전히\s*)?(?:같습니다|같다|동일합니다|동일하다)|(?:동일한|같은)\s*파일(?:입니다|이다|임|[.!]|$)/.test(text) ||
        /\b(?:files?|contents?|they|documents?|copies)\s+(?:are|is)\s+(?:byte[- ]for[- ]byte\s+)?(?:identical|matches)(?=[.,;!]|$)|\b(?:are|is) the same file\b/i.test(text) ||
        /(?<!\bnot )(?<!n't )\b(?:have|has) (?:the same|identical) contents?(?=[.,;!]|$)/i.test(text)) {
      same = true;
    } else if (/(?:실제\s*)?내용[이가은는]\s*(?:서로\s*)?(?:다릅니다|다르다|일치하지\s*않)|\bcontents? (?:differ|are different)\b/i.test(text)) {
      same = false;
    } else return;
  } else same = comparison(text);
  if (same === undefined && !shortened) return;
  const parts = shortened && [...text.matchAll(/\b([a-f\d]{4,64})(?:…|\.\.\.)([a-f\d]{4,64})\b/gi)];
  if (parts && (!parts.length || parts.length > 2)) return;
  const single = same === undefined;
  const names = paths.length ? paths : files.size === 2 ? [...files.keys()] : [];
  if (names.length !== (single ? 1 : 2) || names.some(name => !files.has(name))) return;
  const records = names.map(name => files.get(name));
  const hash = text.match(HASH)?.[0];
  const keys = hash ? [`digest:${algorithm(hash)}`] :
    [...records[0].keys()].filter(k => k.startsWith('digest:') && records.every(r => r.has(k)));
  if (keys.length !== 1) return;
  const values = records.map(r => r.get(keys[0]));
  if (!values.every(Boolean)) return;
  if (!single && (values[0] === values[1]) !== same) return { rule: 'digest-comparison' };
  if (!parts || parts.length > names.length || (parts.length === 1 && same === false)) return;
  let rest = text.replace(HASH, '');
  for (const [i, part] of parts.entries()) {
    if (parts.length === 2) {
      const name = text.slice(0, part.index).trimEnd().replace(/[:=]$/, '').trimEnd().split(/[\s,:]/).at(-1);
      if (name.replace(/^\.\//, '') !== names[i]) return;
    }
    const [, start, end] = part;
    if (start.length + end.length >= values[i].length ||
        !values[i].startsWith(start.toLowerCase()) || !values[i].endsWith(end.toLowerCase())) return { rule: 'file-digest' };
    rest = rest.replace(part[0], '');
  }
  return { verified: !/\d|\[source:/.test(rest) };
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
  const quoted = /^(?:field|tag)\s+is\s+[“"‘']([^”"’']+)[”"’']/i.exec(tail);
  if (quoted) return quoted[1] !== observed;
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

// A successful proof is usable only for the one measured span. Never
// discharge a second number merely because the first happened to match.
export function measurementCheck(facts, text) {
  const piece = /(?:앞|뒤|끝|prefix|suffix)\s*(\d{1,3})\s*(?:자리|자|digits?)?\s*[:=]?\s*([a-f0-9]{4,128})\b/i.exec(text);
  const hash = HASH.exec(text)?.[0];
  if (piece && hash) {
    const digest = facts.get(`digest:${algorithm(hash)}`);
    if (digest) {
      const value = piece[2].toLowerCase();
      return { span: piece[0], rule: value.length !== +piece[1] || !(/^(앞|prefix)/i.test(piece[0]) ? digest.startsWith(value) : digest.endsWith(value)) ? 'file-digest' : null };
    }
  }
  const size = /(?<![\d.,])(\d[\d,]*(?:\.\d+)?)\s*(bytes?\b|바이트|[kmg]?i?b\b)/i.exec(text);
  if (size && facts.get('size')) {
    const power = 'kmg'.indexOf(size[2][0].toLowerCase()) + 1;
    const shown = size[1].replaceAll(',', '');
    // A scaled size is rounded to the digits it is written with. `KB` is said of 1000 and of 1024 bytes.
    const fits = (/i/i.test(size[2]) ? [1024] : [1000, 1024]).some((base) =>
      Number((Number(facts.get('size')) / base ** power).toFixed(shown.split('.')[1]?.length ?? 0)) === Number(shown));
    return { span: size[0], rule: fits ? null : 'file-size' };
  }
  const axes = /\b(\d{1,3}(?:,\d{3})+|\d+)\s*(?:by|[x×])\s*(\d{1,3}(?:,\d{3})+|\d+)\s*(?:pixels?|px)\b/i.exec(text);
  if (axes && facts.get('width') && facts.get('height')) {
    const order = /\bheight first\b/i.test(text) ? ['height', 'width'] : ['width', 'height'];
    const match = order.every((key, i) => axes[i + 1].replaceAll(',', '') === facts.get(key));
    return { span: axes[0], rule: match ? null : 'file-dimension' };
  }
  const rate = /\b(\d+(?:\.\d+)?)\s*(?:fps|frames per second)\b/i.exec(text);
  const ratio = /^(\d+)\/([1-9]\d*)$/.exec(facts.get('tag:rframerate'));
  if (rate && ratio && !/\b(?:about|approx|average|avg)\b/i.test(text)) {
    const observed = +ratio[1] / +ratio[2];
    const rounded = Number(observed.toFixed(Math.min(12, rate[1].split('.')[1]?.length ?? 0)));
    return { span: rate[0], rule: +rate[1] === rounded ? null : 'metadata-field' };
  }
  // The length of a side (`가로 길이: 1920px`) is no time.
  const duration = /(?:재생\s*시간|(?<!(?:가로|세로|대각선)\s*)길이|duration)\s*[:=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?![\d.,]*\s*(?:px\b|픽셀|pixels?\b|글?자(?![가-힣])))\s*(ms\b|초|s\b|seconds?\b)?/i.exec(text);
  if (duration && facts.get('duration') && Number.isFinite(+facts.get('duration'))) {
    const seconds = Number(duration[1].replaceAll(',', '')) / (/^ms$/i.test(duration[2]) ? 1000 : 1);
    return { span: duration[0], rule: seconds === +facts.get('duration') ? null : 'media-duration' };
  }
}
// Turn field mentions into observations independently of any conclusion
// drawn from them. Model and Camera Model Name are alternate EXIF labels.
function observedTags(facts, name) {
  const keys = /^(?:model|cameramodelname|기종|(?:기기|카메라)모델)$/.test(name)
    ? ['tag:model', 'tag:cameramodelname'] : [TAGS.get(name) ?? `tag:${name}`];
  return [...new Set(keys.filter(key => facts.has(key)).map(key => facts.get(key)))];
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
  const codec = /(?:코덱|codec)(?:\s*(?:표기|이름|name))?(?:[은는이가]|\s+is|[:=])\s*([\w.-]+\w)/i.exec(text);
  const encoder = /\b([\w.-]+\w)\s+as (?:the )?encoder\b/i.exec(text);
  for (const [claim, tag] of [[codec, 'codecname'], [encoder, 'encoder']]) {
    const observed = facts.get(`tag:${tag}`);
    if (claim && observed && !/^(?:not|unknown|missing|absent|unavailable)$/i.test(claim[1]) &&
        claim[1].toLowerCase() !== observed.toLowerCase()) return 'metadata-field';
  }
  // Compare a claim about the displayed fields only; a projected listing
  // cannot tell us whether the underlying file has additional metadata.
  const serial = /\b(?:displayed|reported|listed) (?:camera )?serial number (?:is|reads?)\s+([\w-]+)/i.exec(text);
  if (serial && facts.get('probe-list') && !/^(?:not|unknown|missing|absent|unavailable)$/i.test(serial[1])) {
    const values = ['tag:serialnumber', 'tag:cameraserialnumber'].filter(k => facts.has(k)).map(k => facts.get(k));
    if (!values.includes(null) && !values.includes(serial[1])) return 'metadata-field';
  }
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
  for (const [, label] of text.matchAll(ABSENT_FIELD)) {
    const name = label.toLowerCase().replace(/\s/g, '');
    if (observedTags(facts, name).some(Boolean)) return 'metadata-field';
  }
  for (const [, label, quote, plain] of text.matchAll(REPORTED_FIELD)) {
    const name = label.toLowerCase().replace(/\s/g, '');
    const observed = observedTags(facts, name);
    let value = quote ?? plain.trim();
    if (!quote) {
      if (/못했|여부|있는지|미상|불명|unknown|cannot/i.test(value)) continue;
      if (/^(?:없|누락|비어\s*있|(?:표시|출력|기록)되지\s*않|missing\b|absent\b|empty\b)/i.test(value)) {
        if (observed.some(Boolean)) return 'metadata-field';
        continue;
      }
      if (/없|않|있습니다|됩니다|(?:됨|있음)$/.test(value)) continue;
    }
    if (!observed.length && facts.get('exif-list') && /출력|태그|기록|\b(?:exif|output|tag)\b/i.test(text)) return 'metadata-field';
    if (observed.length !== 1 || observed[0] == null) continue;
    if (TAGS.get(name)?.startsWith('time:')) value = value.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3');
    if (value !== observed[0]) return 'metadata-field';
  }
  for (const [key, observed] of facts) {
    if (Date.now() > deadline) return;
    if (key.startsWith('tag:') && observed != null && tagMismatch(text, key.slice(4), observed)) return 'metadata-field';
  }
}

const FIELD_NAME = String.raw`(?<![\w])((?:camera\s*model\s*name|make|model|software|create\s*date|modify\s*date|date\s*time\s*original)(?!\w)|기종|(?:카메라|기기)\s*모델)`;
const ABSENT_FIELD = new RegExp(FIELD_NAME +
  String.raw`(?:\s*\))?\s*(?:(?:기록|항목|필드|태그|값)?[이가은는]?\s*(?:없(?:고|다|음|습니다|었)|누락(?:됨|되었|됐))|(?:(?:field|tag)\s+)?is\s+(?:absent|missing|empty)\b)`, 'gi');

// A field's value ends at its own predicate, not at the end of a list.
const REPORTED_FIELD = new RegExp([
  FIELD_NAME,
  String.raw`(?:\s*\))?(?:(?:\s+(?:field|tag))?\s+(?:is|reads?|was)|(?:\s*(?:항목|필드|태그|값|칸))?(?:에는|[은는이가에]))\s+`,
  String.raw`(?:[“"‘']([^”"’']{1,128})[”"’']|([^,;\n]{1,128}?)(?=\s+and\s+|(?:[이가]\s*(?:남아|기록)|(?:으)?로\s*확인)|(?:이고|이며|입니다|이다|이?라고|(?<=\d)다)(?:[.,\s]|$)|[.;,](?:\s|$)|$))`,
].join(''), 'gi');
