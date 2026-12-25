// File kind by magic header first, extension second. A file whose header says one thing and
// whose extension says another is reported as disguised and is routed by its header.
// Pure Node; reads at most the first 64 KiB of a file (2 MiB for a PDF), never writes.

import { closeSync, openSync, readSync } from 'node:fs';
import { basename, extname } from 'node:path';

const EXT = {
  audio: 'wav mp3 m4a aac flac ogg oga opus amr wma aiff aif caf 3ga m4b',
  image: 'png jpg jpeg gif bmp tif tiff webp heic heif avif ico',
  video: 'mp4 mov avi mkv webm m4v 3gp wmv flv mpg mpeg ts mts ogv',
  document: 'pdf doc docx odt rtf txt md hwp hwpx ppt pptx odp pages key eml msg html htm',
  data: 'csv tsv log jsonl db sqlite sqlite3 xls xlsx ods evtx evt pcap pcapng plist xml json',
  code: 'js mjs cjs ts tsx jsx py rb go rs java kt swift c h cc cpp hpp cs php sh bash zsh ps1 bat cmd lua pl sql',
  executable: 'exe dll sys so dylib apk dex jar class msi elf bin com scr',
  archive: 'zip 7z rar gz tgz bz2 xz zst tar cab',
  disk_image: 'e01 ex01 l01 s01 aff aff4 dd raw img vmdk vhd vhdx dmg qcow2 ad1 mem',
};
const EXT_KIND = new Map(Object.entries(EXT).flatMap(([kind, list]) => list.split(' ').map((ext) => [ext, kind])));

export const hasKnownExtension = path => EXT_KIND.has(extname(path).slice(1).toLowerCase());
export const isDependencyLock = name => /^(?:.+\.lock|(?:package-lock|npm-shrinkwrap|composer\.lock|packages\.lock|deno\.lock)\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum|gradle\.lockfile)$/i.test(name);

// Reports name files the worker may not have opened. Never read them just
// to find out whether a media read should have been recorded.
export function isMediaPath(path) {
  const kind = EXT_KIND.get(extname(path).slice(1).toLowerCase());
  return kind === 'image' || kind === 'audio';
}

export function isVisualDocument(path) {
  const ext = extname(path).slice(1).toLowerCase();
  const kind = EXT_KIND.get(ext);
  return kind === 'image' || kind === 'video' || ext === 'pdf' || ext === 'svg';
}

// Text formats whose extension is a promise about structure, not about bytes.
const TEXT_KINDS = new Set(['document', 'data', 'code']);

const SCREENSHOT = /screen ?shot|screencap|스크린샷|화면 ?캡처|캡처|capture/i;
export const isImagePath = path => EXT_KIND.get(extname(path).slice(1).toLowerCase()) === 'image';
export const isScreenshotPath = path => isImagePath(path) && SCREENSHOT.test(path);

function read(path, length) {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, readSync(fd, buffer, 0, length, 0));
  } finally { closeSync(fd); }
}

const at = (buffer, offset, bytes) => buffer.length >= offset + bytes.length && bytes.every((byte, index) => buffer[offset + index] === byte);
const ascii = (buffer, offset, text) => at(buffer, offset, [...Buffer.from(text, 'latin1')]);

// Ogg multiplexes streams: all beginning-of-stream pages precede the media.
function oggKind(head) {
  let page = 0;
  while (ascii(head, page, 'OggS\x00\x02') && page + 27 <= head.length) {
    const payload = page + 27 + head[page + 26];
    if (payload > head.length) break;
    let end = payload;
    for (let i = page + 27; i < payload; i++) end += head[i];
    if (end > head.length) break;
    if ((end - payload >= 7 && ascii(head, payload, '\x80theora'))
      || (end - payload >= 6 && ascii(head, payload, 'OVP80\x01'))) return 'video';
    page = end;
  }
  return 'audio';
}

// EBML IDs keep their length bit; sizes drop it. Only the outer Segment can
// extend beyond our sample: a cut-off Tracks list could still contain video.
function* ebmlChildren(head, start, end) {
  let pos = start;
  while (pos < end) {
    const idBytes = Math.clz32(head[pos]) - 23;
    if (idBytes > 4 || pos + idBytes >= end) return;
    const id = head.readUIntBE(pos, idBytes);
    pos += idBytes;
    const sizeBytes = Math.clz32(head[pos]) - 23;
    if (sizeBytes > 8 || pos + sizeBytes > end) return;
    let size = head[pos++] & (0xff >> sizeBytes);
    for (let i = 1; i < sizeBytes; i++) size = size * 256 + head[pos++];
    const next = id === 0x18538067 ? Math.min(end, pos + size) : pos + size;
    if (next > end) return;
    yield { id, start: pos, end: next };
    pos = next;
  }
}

function matroskaKind(head) {
  for (const segment of ebmlChildren(head, 0, head.length)) {
    if (segment.id !== 0x18538067) continue;
    for (const tracks of ebmlChildren(head, segment.start, segment.end)) {
      if (tracks.id !== 0x1654ae6b) continue;
      let audio = false;
      for (const entry of ebmlChildren(head, tracks.start, tracks.end)) {
        if (entry.id !== 0xae) continue;
        for (const field of ebmlChildren(head, entry.start, entry.end)) {
          if (field.id !== 0x83) continue;
          let type = field.start;
          while (type < field.end && head[type] === 0) type++;
          if (type !== field.end - 1) continue;
          if (head[type] === 1) return 'video';
          if (head[type] === 2) audio = true;
        }
      }
      if (audio) return 'audio';
    }
  }
  return 'video';
}

// What the tracks of an MP4 hold, by their handlers; null when the head does not list them. The general brands
// (`mp42`, `isom`) hold either.
function mp4Tracks(head) {
  const text = head.toString('latin1');
  return /hdlr[\s\S]{8}vide/.test(text) ? 'video' : /hdlr[\s\S]{8}soun/.test(text) ? 'audio' : null;
}

// Header -> { magic, kind }. null when the bytes say nothing a table can tell.
export function sniffMagic(head) {
  if (ascii(head, 0, 'EVF\x09\x0d\x0a\xff\x00')) return { magic: 'ewf-e01', kind: 'disk_image' };
  if (ascii(head, 0, 'EVF2\x0d\x0a\x81\x00')) return { magic: 'ewf2-ex01', kind: 'disk_image' };
  if (ascii(head, 0, 'LVF\x09\x0d\x0a\xff\x00')) return { magic: 'ewf-l01', kind: 'disk_image' };
  if (ascii(head, 0, 'AFF10')) return { magic: 'aff', kind: 'disk_image' };
  if (ascii(head, 0, 'KDMV')) return { magic: 'vmdk', kind: 'disk_image' };
  if (ascii(head, 0, 'vhdxfile')) return { magic: 'vhdx', kind: 'disk_image' };
  if (ascii(head, 0, 'QFI\xfb')) return { magic: 'qcow', kind: 'disk_image' };
  if (at(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { magic: 'png', kind: 'image' };
  if (at(head, 0, [0xff, 0xd8, 0xff])) return { magic: 'jpeg', kind: 'image' };
  if (ascii(head, 0, 'GIF87a') || ascii(head, 0, 'GIF89a')) return { magic: 'gif', kind: 'image' };
  if (ascii(head, 0, 'II*\x00') || ascii(head, 0, 'MM\x00*')) return { magic: 'tiff', kind: 'image' };
  if (ascii(head, 0, 'BM') && head.length >= 14 && head.readUInt32LE(2) > 26 && head[6] === 0 && head[7] === 0) return { magic: 'bmp', kind: 'image' };
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WAVE')) return { magic: 'wav', kind: 'audio' };
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'AVI ')) return { magic: 'avi', kind: 'video' };
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return { magic: 'webp', kind: 'image' };
  if (ascii(head, 0, 'FORM') && (ascii(head, 8, 'AIFF') || ascii(head, 8, 'AIFC'))) return { magic: 'aiff', kind: 'audio' };
  if (ascii(head, 4, 'ftyp')) {
    const brand = head.subarray(8, 12).toString('latin1');
    if (/^M4[AB] /.test(brand)) return { magic: `mp4-${brand.trim()}`, kind: 'audio' };
    if (/^(heic|heix|hevc|mif1|msf1|avif)$/.test(brand)) return { magic: brand, kind: 'image' };
    return { magic: `mp4-${brand.trim() || 'iso'}`, kind: mp4Tracks(head) ?? 'video' };
  }
  if (at(head, 0, [0x1a, 0x45, 0xdf, 0xa3])) return { magic: 'matroska', kind: matroskaKind(head) };
  if (ascii(head, 0, 'fLaC')) return { magic: 'flac', kind: 'audio' };
  if (ascii(head, 0, 'OggS')) return { magic: 'ogg', kind: oggKind(head) };
  if (ascii(head, 0, 'ID3')) return { magic: 'mp3', kind: 'audio' };
  if (ascii(head, 0, '#!AMR')) return { magic: 'amr', kind: 'audio' };
  if (ascii(head, 0, 'caff')) return { magic: 'caf', kind: 'audio' };
  // ASF carries both .wma and .wmv; classifyFile lets an audio extension keep it audio.
  if (at(head, 0, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])) return { magic: 'asf', kind: 'video' };
  if (ascii(head, 0, 'FLV\x01')) return { magic: 'flv', kind: 'video' };
  if (at(head, 0, [0x00, 0x00, 0x01, 0xba]) || at(head, 0, [0x00, 0x00, 0x01, 0xb3])) return { magic: 'mpeg-ps', kind: 'video' };
  if (head.length >= 377 && head[0] === 0x47 && head[188] === 0x47 && head[376] === 0x47) return { magic: 'mpeg-ts', kind: 'video' };
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return { magic: 'aac', kind: 'audio' };
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x06) !== 0) return { magic: 'mp3', kind: 'audio' };
  if (ascii(head, 0, '%PDF-')) return { magic: 'pdf', kind: 'document' };
  if (ascii(head, 0, '{\\rtf')) return { magic: 'rtf', kind: 'document' };
  if (at(head, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return { magic: 'ole', kind: 'document' };
  if (ascii(head, 0, 'SQLite format 3\x00')) return { magic: 'sqlite', kind: 'data' };
  if (ascii(head, 0, 'ElfFile\x00')) return { magic: 'evtx', kind: 'data' };
  if (at(head, 0, [0xd4, 0xc3, 0xb2, 0xa1]) || at(head, 0, [0xa1, 0xb2, 0xc3, 0xd4]) || at(head, 0, [0x0a, 0x0d, 0x0d, 0x0a])) return { magic: 'pcap', kind: 'data' };
  if (ascii(head, 0, 'bplist00')) return { magic: 'bplist', kind: 'data' };
  if (ascii(head, 0, 'MZ') && head.includes(0)) return { magic: 'pe', kind: 'executable' };
  if (at(head, 0, [0x7f, 0x45, 0x4c, 0x46])) return { magic: 'elf', kind: 'executable' };
  if ([[0xfe, 0xed, 0xfa, 0xce], [0xfe, 0xed, 0xfa, 0xcf], [0xce, 0xfa, 0xed, 0xfe], [0xcf, 0xfa, 0xed, 0xfe]].some((bytes) => at(head, 0, bytes))) return { magic: 'macho', kind: 'executable' };
  if (at(head, 0, [0xca, 0xfe, 0xba, 0xbe])) return { magic: 'macho-fat-or-class', kind: 'executable' };
  if (ascii(head, 0, 'dex\n')) return { magic: 'dex', kind: 'executable' };
  if (ascii(head, 0, 'PK\x03\x04')) {
    const names = head.toString('latin1');
    // The folder at the head of an entry's name: `password/a.txt` is in no `word/`.
    const office = /PK\x03\x04[\s\S]{26}(word|ppt|xl)\//.exec(names)?.[1];
    if (office === 'word') return { magic: 'docx', kind: 'document' };
    if (office === 'ppt') return { magic: 'pptx', kind: 'document' };
    if (office === 'xl') return { magic: 'xlsx', kind: 'data' };
    if (names.includes('AndroidManifest.xml') || names.includes('classes.dex')) return { magic: 'apk', kind: 'executable' };
    if (names.includes('META-INF/MANIFEST.MF')) return { magic: 'jar', kind: 'executable' };
    if (names.includes('mimetypeapplication/vnd.oasis.opendocument.spreadsheet')) return { magic: 'ods', kind: 'data' };
    if (names.includes('mimetypeapplication/vnd.oasis.opendocument')) return { magic: 'odf', kind: 'document' };
    if (names.includes('mimetypeapplication/hwp+zip')) return { magic: 'hwpx', kind: 'document' };
    return { magic: 'zip', kind: 'archive' };
  }
  if (at(head, 0, [0x1f, 0x8b])) return { magic: 'gzip', kind: 'archive' };
  if (ascii(head, 0, 'BZh')) return { magic: 'bzip2', kind: 'archive' };
  if (at(head, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return { magic: 'xz', kind: 'archive' };
  if (at(head, 0, [0x28, 0xb5, 0x2f, 0xfd])) return { magic: 'zstd', kind: 'archive' };
  if (at(head, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return { magic: '7z', kind: 'archive' };
  if (ascii(head, 0, 'Rar!\x1a\x07')) return { magic: 'rar', kind: 'archive' };
  if (ascii(head, 0, 'MSCF')) return { magic: 'cab', kind: 'archive' };
  if (ascii(head, 257, 'ustar')) return { magic: 'tar', kind: 'archive' };
  return null;
}

// The text of a head, or null when it is not text: UTF-8 (BOM optional), UTF-16 with a BOM or with
// the zero byte of every other position, and CP949/EUC-KR (Korean Windows Excel and Notepad).
const decoder = (label) => new TextDecoder(label, { fatal: false, ignoreBOM: false });
function decodeText(head) {
  if (!head.length) return { text: '', encoding: 'utf8' };
  if (at(head, 0, [0xff, 0xfe])) return plausible(decoder('utf-16le').decode(head), 'utf16le');
  if (at(head, 0, [0xfe, 0xff])) return plausible(decoder('utf-16be').decode(head), 'utf16be');
  const sample = head.subarray(0, Math.min(head.length, 4096) & ~1);
  if (sample.length >= 8) {
    const zeros = (parity) => sample.filter((byte, index) => index % 2 === parity && byte === 0).length / (sample.length / 2);
    if (zeros(1) > 0.3 && zeros(0) === 0) return plausible(decoder('utf-16le').decode(head), 'utf16le');
    if (zeros(0) > 0.3 && zeros(1) === 0) return plausible(decoder('utf-16be').decode(head), 'utf16be');
  }
  if (head.includes(0)) return null;
  const utf8 = plausible(head.toString('utf8'), 'utf8');
  if (utf8) return utf8;
  // A 64 KiB head may cut the last character; one replacement at the end is not evidence.
  const korean = plausible(decoder('euc-kr').decode(head).replace(/\uFFFD$/u, ''), 'cp949');
  return korean && /[\uAC00-\uD7A3]/u.test(korean.text) ? korean : null;
}

function plausible(text, encoding) {
  const bad = (text.match(/\uFFFD/g) ?? []).length;
  const control = (text.match(/[\u0000-\u0008\u000e-\u001f]/g) ?? []).length;
  return bad <= 2 && control <= text.length / 100 ? { text: text.replace(/^\uFEFF/u, ''), encoding } : null;
}

const CHAT = [
  /님과 카카오톡 대화|저장한 날짜 ?:|^-{5,} \d{4}년 \d{1,2}월 \d{1,2}일/m, // KakaoTalk text export
  /^\[[^\]\n]{1,30}\] \[(?:오전|오후|AM|PM) ?\d{1,2}:\d{2}\]/m, // KakaoTalk line
  /^\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}(?:\s?[AP]M)? - [^:\n]{1,40}: /m, // WhatsApp
  /^\[\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?\] [^:\n]{1,40}: /m, // WhatsApp (iOS)
  /"messages"\s*:\s*\[[\s\S]{0,400}"from"\s*:/, // Telegram JSON
];
const TIMESTAMP_LINE = /^(?:\[?\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}|\w{3} [ \d]\d \d{2}:\d{2}:\d{2}|\d{2}\/\w{3}\/\d{4}:\d{2}:\d{2})/;

function textKind(text, extKind) {
  if (CHAT.some((pattern) => pattern.test(text))) return 'chat_export';
  if (extKind && TEXT_KINDS.has(extKind)) return extKind;
  const lines = text.split(/\r?\n/).filter(Boolean).slice(0, 20);
  if (/^#!/.test(text)) return 'code';
  if (lines.length >= 3 && lines.filter((line) => TIMESTAMP_LINE.test(line)).length >= Math.ceil(lines.length * 0.6)) return 'data';
  const commas = lines.slice(0, 6).map((line) => (line.match(/,/g) ?? []).length);
  if (commas.length >= 3 && commas[0] >= 2 && commas.every((count) => count === commas[0])) return 'data';
  return 'document';
}

// PDFs with text carry fonts; a scan is pictures of pages.
function pdfKind(path) {
  const body = read(path, 2 * 1024 * 1024).toString('latin1');
  if (/\/Font\b/.test(body)) return 'document';
  return /\/Image\b|\/XObject\b/.test(body) ? 'scanned_doc' : 'document';
}

// Whether the header carries sound alone as well as pictures and the head does not say which: a phone's `.m4a`
// is often `mp42` or `isom`, with its tracks listed at the end.
const sharesAudio = (magic, head) => magic === 'asf' || (/^mp4-(?:mp4[12]|iso\w|3gp\w|dash)$/.test(magic) && mp4Tracks(head) === null);

export function classifyFile(path) {
  const name = basename(path);
  const ext = extname(name).slice(1).toLowerCase();
  const extKind = EXT_KIND.get(ext) ?? null;
  const head = read(path, 64 * 1024);
  // A UTF-16 byte-order mark is text before it is an MPEG sync word (FF FE / FE FF).
  const bom = at(head, 0, [0xff, 0xfe]) || at(head, 0, [0xfe, 0xff]) ? decodeText(head) : null;
  const sniffed = bom ? null : sniffMagic(head);
  const text = sniffed ? null : bom ?? decodeText(head);
  let fileKind;
  let magic = sniffed?.magic ?? null;
  if (sniffed) {
    fileKind = sniffed.kind;
    if (magic === 'pdf') fileKind = pdfKind(path);
    if (magic === 'ole' && extKind === 'data') fileKind = 'data';
    if (extKind === 'audio' && sharesAudio(magic, head)) fileKind = 'audio';
  } else if (text) {
    magic = 'text';
    fileKind = textKind(text.text, extKind);
  } else {
    // Nothing in the header to go by: the extension is the second witness.
    fileKind = extKind ?? 'unknown';
  }
  if (fileKind === 'image' && SCREENSHOT.test(name)) fileKind = 'screenshot';
  // Disguised: the header names a binary format the extension does not. Text in a text
  // extension, or a container whose extension names its contents (.docx in zip), is not.
  const byMagic = sniffed?.kind ?? null;
  const disguised = Boolean(byMagic && extKind && byMagic !== extKind
    && !(byMagic === 'document' && extKind === 'data') && !(byMagic === 'data' && extKind === 'document')
    && !(byMagic === 'archive' && ['document', 'data', 'executable'].includes(extKind))
    && !(byMagic === 'executable' && extKind === 'archive')
    && !(magic === 'matroska' && ext === 'webm') && !(magic === 'ogg' && ext === 'ogg')
    // `.wma` is ASF audio; `.ts` is both TypeScript and MPEG transport stream.
    && !(extKind === 'audio' && fileKind === 'audio') && !(magic === 'mpeg-ts' && ext === 'ts'));
  return { name, ext: ext || null, extKind, magic, fileKind, disguised };
}
