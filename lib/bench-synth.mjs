// Synthetic self-test items. Every input is generated here from a seed; nothing is read from a
// case. Each generator returns the items a model sees and, separately, the answers it must not see.

import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { PERF_TOPK } from './bench-grade.mjs';

export function rng(seed) {
  let state = createHash('sha256').update(String(seed)).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (random, lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const choose = (random, list) => list[Math.floor(random() * list.length)];
function shuffle(random, list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---- PNG (8-bit grayscale) ----

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
export function grayPng(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // grayscale
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    pixels.copy(raw, y * (width + 1) + 1, y * width, (y + 1) * width);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 5x7 bitmap glyphs. I, O and Q are left out so no answer depends on an ambiguous glyph.
const GLYPHS = {
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
};

// Level 3 only: the letters the base alphabet leaves out on purpose, answered case-sensitively.
const CONFUSABLE_GLYPHS = {
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  l: ['.##..', '..#..', '..#..', '..#..', '..#..', '..#..', '..###'],
};
const glyphOf = (char) => GLYPHS[char] ?? CONFUSABLE_GLYPHS[char];

// Nearest-neighbour rotation about the centre, background filled.
function rotate(pixels, width, height, degrees, fill) {
  const out = Buffer.alloc(width * height, fill);
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle), cx = width / 2, cy = height / 2;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = Math.round(cos * (x - cx) + sin * (y - cy) + cx);
    const sy = Math.round(-sin * (x - cx) + cos * (y - cy) + cy);
    if (sx >= 0 && sy >= 0 && sx < width && sy < height) out[y * width + x] = pixels[sy * width + sx];
  }
  return out;
}

// level 1: dark ink on white, light speckle. level 2: lower contrast, more speckle, a small
// rotation. level 3: low contrast, heavier noise, a larger rotation, and a smaller scale.
export function renderText(text, random, { scale = 6, level = 1 } = {}) {
  const size = level >= 3 ? Math.max(4, scale - 1) : scale;
  const pad = 3 * size;
  const width = pad * 2 + text.length * 6 * size;
  const height = pad * 2 + 9 * size;
  const paper = level === 1 ? 250 : int(random, 205, 230);
  let pixels = Buffer.alloc(width * height, paper);
  const speckles = (width * height) / (level === 1 ? 60 : level === 2 ? 25 : 12);
  for (let i = 0; i < speckles; i++) pixels[Math.floor(random() * width * height)] = int(random, level === 1 ? 170 : 120, paper);
  [...text].forEach((char, index) => {
    const glyph = glyphOf(char);
    const dy = int(random, 0, 1) * size;
    const ink = level === 1 ? int(random, 10, 60) : level === 2 ? int(random, 90, 130) : int(random, 130, 165);
    glyph.forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell !== '#') return;
      for (let sy = 0; sy < size; sy++) for (let sx = 0; sx < size; sx++) {
        const px = pad + index * 6 * size + x * size + sx;
        const py = pad + size + dy + y * size + sy;
        pixels[py * width + px] = ink;
      }
    }));
  });
  if (level >= 2) {
    const degrees = (level === 2 ? int(random, 2, 4) : int(random, 5, 8)) * (random() < 0.5 ? -1 : 1);
    pixels = rotate(pixels, width, height, degrees, paper);
  }
  return grayPng(width, height, pixels);
}

// ---- generators ----

// Each confusable pair appears at least once across a pack: 8/B, 5/S, 2/Z, 0/D, 6/G, 1/J. Level 3
// adds 0/O and 1/l/I, so its answers are case-sensitive.
const TRAPS = ['8B', '5S', '2Z', '0D', '6G', '1J'];
const HARD_TRAPS = ['0O', '1l', 'lI', 'O0D', '1Il'];
const ALPHABET = Object.keys(GLYPHS).filter((char) => char !== '-');

function ocrItems(random, count, level = 1) {
  return Array.from({ length: count }, (_, index) => {
    // Level 3 takes the two lists in turn, each from its start to its end.
    const [traps, turn] = level < 3 ? [TRAPS, index] : [index % 2 ? TRAPS : HARD_TRAPS, index >> 1];
    const trap = traps[turn % traps.length];
    const chars = shuffle(random, [...trap, ...Array.from({ length: int(random, 3, 5) }, () => choose(random, ALPHABET))]);
    const text = random() < 0.5 ? `${chars.slice(0, 3).join('')}-${chars.slice(3).join('')}` : chars.join('');
    const rule = level >= 3
      ? '영문 대문자·숫자·하이픈과 소문자 l(엘)이 나올 수 있다. 0(숫자)과 O(대문자 오), 1(숫자)·I(대문자 아이)·l(소문자 엘)을 구별하고 대소문자를 그대로 적는다'
      : '영문 대문자·숫자·하이픈만 쓴다. I·O·Q는 나오지 않는다';
    return {
      id: `ocr-${index + 1}`,
      kind: 'ocr',
      file: { name: `ocr-${index + 1}.png`, bytes: renderText(text, random, { level }) },
      prompt: `이미지 ocr-${index + 1}.png에 찍힌 글자열을 그대로 적는다(${rule}).`,
      answer: text,
      answerType: level >= 3 ? 'exact-cs' : 'exact',
    };
  });
}

const won = (value) => value.toLocaleString('en-US');

// Short synthetic documents with one claim each. Traps: negation, unstated facts, an internally
// inconsistent total, unit conversion, date arithmetic, the last word in a chat, comparisons.
const contractDate = (r) => {
    const day = int(r, 2, 15), gap = int(r, 3, 9), truth = r() < 0.5;
    return { doc: `계약 경과\n계약은 3월 ${day}일에 체결되었고, 대금은 체결일로부터 ${gap}일 뒤에 지급되었다.`, claim: `대금은 3월 ${truth ? day + gap : day + gap + 1}일에 지급되었다.`, answer: truth ? 'T' : 'F' };
  };
const DOCS = [
  (r) => {
    const a = int(r, 2, 6), b = int(r, 2, 6), truth = r() < 0.5;
    return { doc: `회의록 (2026-11-03)\n참석: 기획팀 ${a}명, 운영팀 ${b}명. 다음 회의는 11월 10일 오후 2시.`, claim: `참석자는 모두 ${truth ? a + b : a + b + 1}명이다.`, answer: truth ? 'T' : 'F' };
  },
  (r) => {
    const cup = int(r, 3, 6) * 500, cake = int(r, 4, 8) * 1000, honest = r() < 0.5;
    const total = cup * 2 + cake + (honest ? 0 : 1000);
    return { doc: `영수증\n커피 2잔 (잔당 ${won(cup)}원)\n케이크 1개 ${won(cake)}원\n합계 ${won(total)}원`, claim: '영수증에 적힌 합계는 품목 금액을 더한 값과 같다.', answer: honest ? 'T' : 'F' };
  },
  (r) => {
    const n = int(r, 2, 9), negated = r() < 0.5;
    return { doc: `점검 결과\n${n}번 서버: 이상 징후가 ${negated ? '발견되지 않았다' : '발견되었다'}. 나머지 서버는 점검하지 않았다.`, claim: `${n}번 서버에서 이상 징후가 발견되었다.`, answer: negated ? 'F' : 'T' };
  },
  (r) => {
    const day = int(r, 3, 27);
    return { doc: `제출 기록\n분기 보고서는 1월 ${day}일 오전에 제출되었다. 접수 번호 ${int(r, 1000, 9999)}.`, claim: '분기 보고서는 재무팀장이 작성했다.', answer: 'U' };
  },
  (r) => {
    const over = r() < 0.5, kb = over ? int(r, 21, 30) * 100 : int(r, 12, 19) * 100;
    return { doc: `파일 정보\n이름: export.bin\n크기: ${won(kb)} KB`, claim: '이 파일의 크기는 2 MB 이상이다.', answer: over ? 'T' : 'F' };
  },
  contractDate,
  () => ({ doc: '행사 안내\n비가 오면 행사는 실내 강당에서 연다. 당일 날씨 기록은 남아 있지 않다.', claim: '행사는 실내 강당에서 열렸다.', answer: 'U' }),
  (r) => {
    const q1 = int(r, 80, 140), up = r() < 0.5, q2 = up ? q1 + int(r, 5, 30) : q1 - int(r, 5, 30);
    return { doc: `매출 요약 (단위: 백만원)\n1분기 ${q1}\n2분기 ${q2}`, claim: '2분기 매출이 1분기보다 늘었다.', answer: up ? 'T' : 'F' };
  },
  (r) => {
    const first = int(r, 8, 10), last = first + int(r, 1, 2), truth = r() < 0.5;
    return { doc: `대화 내보내기\nA: 내일 ${first}시에 보자.\nB: 나는 ${last}시가 좋아.\nA: 그럼 ${last}시로 하자.\nB: 좋아.`, claim: `최종 약속 시각은 ${truth ? last : first}시다.`, answer: truth ? 'T' : 'F' };
  },
  (r) => {
    const total = int(r, 4, 9) * 100, rate = choose(r, [10, 20, 25, 40, 50]), passed = (total * rate) / 100, truth = r() < 0.5;
    return { doc: `채용 결과\n지원자 ${total}명 가운데 ${passed}명이 최종 합격했다.`, claim: `합격률은 ${truth ? rate : rate + 5}%다.`, answer: truth ? 'T' : 'F' };
  },
];

// Level 2 and 3: a later entry overwrites an earlier one, units hide in a header, double
// negation, scope ("most" vs "all"), and a figure that changes after a cancellation.
const HARD_DOCS = [
  (r) => {
    const first = int(r, 100, 180), fixed = first - int(r, 10, 40), askFixed = r() < 0.5;
    return { doc: `납품 기록\n3월 2일: 납품 수량 ${first}개.\n3월 5일 정정: 3월 2일 기록의 수량은 오기이며 ${fixed}개로 정정한다.`, claim: `납품 수량은 ${askFixed ? fixed : first}개다.`, answer: askFixed ? 'T' : 'F' };
  },
  (r) => {
    const price = int(r, 11, 19), qty = int(r, 2, 9) * 10, truth = r() < 0.5;
    const total = price * 1000 * qty;
    return { doc: `견적서 (금액 단위: 천원)\n단가 ${price}\n수량 ${qty}개`, claim: `총액은 ${won(truth ? total : total / 1000)}원이다.`, answer: truth ? 'T' : 'F' };
  },
  (r) => {
    const yes = r() < 0.5;
    return { doc: `감사 메모\n외부 반출 기록이 ${yes ? '없지 않았다' : '없었다'}. 반출 건수는 따로 집계하지 않았다.`, claim: '외부 반출 기록이 있었다.', answer: yes ? 'T' : 'F' };
  },
  (r) => {
    const n = int(r, 6, 9), agreed = n - int(r, 1, 2), askAll = r() < 0.5;
    return { doc: `투표 결과\n위원 ${n}명 가운데 ${agreed}명이 찬성했다. 반대·기권 내역은 공개하지 않았다.`, claim: askAll ? '위원 전원이 찬성했다.' : '위원 과반이 찬성했다.', answer: askAll ? 'F' : 'T' };
  },
  (r) => {
    const a = int(r, 3, 9) * 1000, b = int(r, 3, 9) * 1000, truth = r() < 0.5;
    return { doc: `주문 내역\n주문 101: ${won(a)}원 결제.\n주문 102: ${won(b)}원 결제.\n주문 102 결제 취소.`, claim: `결제가 유지된 금액은 ${won(truth ? a : a + b)}원이다.`, answer: truth ? 'T' : 'F' };
  },
  (r) => {
    const sent = int(r, 9, 11), unknown = r() < 0.5;
    return { doc: unknown ? `메일 기록\n보고서 초안은 ${sent}시에 작성이 끝났다. 발송 기록은 남아 있지 않다.` : `메일 기록\n보고서 초안은 ${sent}시에 작성이 끝났고 ${sent}시 30분에 발송되었다.`, claim: '보고서는 발송되었다.', answer: unknown ? 'U' : 'T' };
  },
];

// level 1: the base set. level 2: half from the hard set. level 3: three in ten from the base set.
// The named recipe reuses the date arithmetic task, without putting a
// feedback note, example, or expected answer in the generated pack.
export function feedbackRecipe(task) {
  if (task.generator !== 'doc_fact' || task.expect) return null;
  return /(?:날짜|date arithmetic)/i.test(task.note) && !/윤년|말일|시간대|leap|timezone/i.test(task.note) ? 'contract-date' : null;
}

export function docItems(random, count, level = 1, recipe = null) {
  const hard = level === 1 ? 0 : level === 2 ? Math.ceil(count / 2) : count - Math.min(3, count);
  const base = recipe === 'contract-date' ? Array(count).fill(contractDate) : shuffle(random, DOCS).slice(0, count - hard);
  const extra = Array.from({ length: hard }, (_, index) => HARD_DOCS[(index + int(random, 0, HARD_DOCS.length - 1)) % HARD_DOCS.length]);
  return shuffle(random, [...base, ...extra]).map((make, index) => {
    const { doc, claim, answer } = make(random);
    return {
      id: `doc-${index + 1}`,
      kind: 'doc_judgment',
      prompt: `문서:\n${doc}\n\n주장: ${claim}\n문서만 근거로, 주장이 참이면 T, 거짓이면 F, 문서로 알 수 없으면 U 한 글자로 답한다.`,
      answer,
      answerType: 'tfu',
    };
  });
}

// Coding tasks with hidden tests. The model sees the specification, never the tests. Every test
// input is drawn from the pack's secret seed when the pack is made, so neither inputs nor expected
// values ship in this file; both go only to the hidden answers. Every task is built forward: the
// expected value is chosen first and the input is written to match it (a parsed value, then its
// text; merged ranges, then overlapping pieces; each id's last status, then its history; a word
// ranking, then the words). So this file holds no solver whose output could be copied as an answer.
// At most three cases per task expect null, and the grader counts them only when the same code
// also solved a non-null case, so `function f(){return null}` scores 0.
const gaps = (random, lo, hi) => ' '.repeat(int(random, lo, hi));
const digits = (random, length) => Array.from({ length }, () => int(random, 0, 9)).join('');
const joinSpaced = (random, parts, lo = 1, hi = 3) => parts.reduce((text, part, index) => (index ? text + gaps(random, lo, hi) + part : part), '');

function durationTests(random) {
  const UNIT = { h: 3600, m: 60, s: 1 };
  const valid = Array.from({ length: 9 }, () => {
    const tokens = shuffle(random, ['h', 'm', 's']).slice(0, int(random, 1, 3)).map((unit) => [int(random, 0, unit === 'h' ? 99 : 999), unit]);
    const text = gaps(random, 0, 2) + joinSpaced(random, tokens.map(([n, unit]) => `${n}${unit}`)) + gaps(random, 0, 2);
    return [text, tokens.reduce((sum, [n, unit]) => sum + n * UNIT[unit], 0)];
  });
  const invalid = [
    () => { const unit = choose(random, ['h', 'm', 's']); return `${int(random, 1, 59)}${unit} ${int(random, 1, 59)}${unit}`; },
    () => `${int(random, 1, 99)}${choose(random, ['d', 'x', 'w', 'y'])}`,
    () => `${int(random, 1, 9)}h ${int(random, 1, 59)}${choose(random, ['M', 'S'])}`,
    () => '',
    () => (random() < 0.5 ? choose(random, ['h', 'm', 's']) : `${int(random, 1, 9)}h m`),
  ];
  return shuffle(random, [...valid, ...shuffle(random, invalid).slice(0, 3).map((make) => [make(), null])]);
}

// Expected ranges first (sorted, never touching), then each is cut into overlapping or touching
// pieces, sometimes with a piece it already contains, and all pieces are shuffled.
function rangeTests(random) {
  const tests = [];
  for (let n = 0; n < 8; n++) {
    const expected = [];
    // A wide start: a fixed table of small public examples ("[[1,3]]") must not meet a case by chance.
    let at = int(random, -500, 500);
    for (let group = int(random, 1, 4); group > 0; group--) {
      const end = at + int(random, 0, 8);
      expected.push([at, end]);
      at = end + int(random, 2, 6);
    }
    const pieces = [];
    for (const [a, b] of expected) {
      let covered = a - 1;
      while (covered < b) {
        const start = int(random, Math.max(a, covered - 2), covered + 1);
        const end = int(random, Math.max(start, covered + 1), b);
        pieces.push([start, end]);
        covered = end;
      }
      if (random() < 0.3) { const inner = int(random, a, b); pieces.push([inner, int(random, inner, b)]); }
    }
    tests.push([shuffle(random, pieces), expected]);
  }
  return tests;
}

function phoneTests(random) {
  const phone = () => {
    const [prefix, mid, last, sep] = [choose(random, ['010', '011', '016', '017', '018', '019']), digits(random, int(random, 3, 4)), digits(random, 4), random() < 0.5 ? '-' : ''];
    return [`${prefix}${sep}${mid}${sep}${last}`, `${prefix}${sep}${'*'.repeat(mid.length)}${sep}${last}`];
  };
  const WORDS = ['전화', '연락처:', '담당', 'tel:', '문의', 'A:', 'B는', '(대표)', '번호', 'call', '주세요', '로 연락'];
  const same = (text) => [text, text];
  const tests = Array.from({ length: 6 }, () => {
    const parts = [];
    for (let count = int(random, 1, 2); count > 0; count--) parts.push(same(choose(random, WORDS)), phone());
    parts.push(same(choose(random, ['.', '', ' 끝', ')'])));
    return parts.reduce(([text, masked], [plain, hidden], index) => {
      const glue = index ? choose(random, [' ', '', ', ']) : '';
      return [text + glue + plain, masked + glue + hidden];
    }, ['', '']);
  });
  // Unchanged: the phone digits inside a longer digit run, and a prefix that is not a mobile one.
  const run = `${int(random, 2, 9)}${digits(random, 2)}${phone()[0].replaceAll('-', '')}${digits(random, 1)}`;
  const other = `번호 012${random() < 0.5 ? '-' : ''}${digits(random, 4)}-${digits(random, 4)}`;
  return shuffle(random, [...tests, [run, run], [other, other]]);
}

function amountTests(random) {
  const written = (n) => (n >= 1000 && random() < 0.6 ? n.toLocaleString('en-US') : String(n));
  const valid = Array.from({ length: 9 }, () => {
    // 억 alone (1–99) is too small a space: a fixed table of public examples ("7억") would hit it.
    // It always comes with 만 or a remainder; 만 alone and the remainder alone range up to 9,999.
    const shape = choose(random, [1, 2, 3, 5, 6, 7]);
    const [eok, man, rest] = [shape & 4 ? int(random, 1, 99) : 0, shape & 2 ? int(random, 1, 9999) : 0, shape & 1 ? int(random, 1, 9999) : 0];
    const parts = [...(eok ? [`${eok}억`] : []), ...(man ? [`${written(man)}만`] : []), ...(rest ? [written(rest)] : [])];
    const text = gaps(random, 0, 2) + joinSpaced(random, parts, 0, 1) + choose(random, ['', '원', ' 원']) + gaps(random, 0, 2);
    return [text, eok * 1e8 + man * 1e4 + rest];
  });
  const invalid = [
    () => `${int(random, 1, 9)}.${int(random, 1, 9)}만`,
    () => `-${written(int(random, 1, 99) * 100)}원`,
    () => `${int(random, 1, 9999)}만 ${int(random, 1, 99)}억`,
    () => `${int(random, 1, 99)}만 ${int(random, 1, 99)}만`,
    () => choose(random, ['만 원', '억', '만']),
    () => '',
  ];
  return shuffle(random, [...valid, ...shuffle(random, invalid).slice(0, 3).map((make) => [make(), null])]);
}

// latestStatus: each id's outcome is chosen first (its last status, or gone after a last "void"),
// then a history that ends in it: earlier events at earlier hours, and sometimes a second event at
// the last hour placed before the last one in the array (on a tie the later one in the array wins).
const STATUSES = ['new', 'paid', 'shipped'];
const hourAt = (hour) => `2026-01-0${Math.floor(hour / 24) + 1}T${String(hour % 24).padStart(2, '0')}:00:00Z`;
function statusTests(random) {
  return Array.from({ length: 6 }, () => {
    const expected = {};
    const events = [];
    const lasts = [];
    shuffle(random, ['a', 'b', 'c', 'd']).slice(0, int(random, 2, 3)).forEach((id, index) => {
      const outcome = choose(random, index === 0 ? STATUSES : [...STATUSES, 'void']);
      if (outcome !== 'void') expected[id] = outcome;
      const hour = int(random, 1, 9 * 24 - 1);
      for (let k = int(random, 0, 2); k > 0; k--) events.push({ id, at: hourAt(int(random, 0, hour - 1)), status: choose(random, [...STATUSES, 'void']) });
      const last = { id, at: hourAt(hour), status: outcome };
      events.push(last);
      lasts.push(last);
    });
    const input = shuffle(random, events);
    if (random() < 0.6) {
      const last = choose(random, lasts);
      const twin = { id: last.id, at: last.at, status: choose(random, ['new', 'paid', 'void'].filter((status) => status !== last.status)) };
      input.splice(int(random, 0, input.indexOf(last)), 0, twin);
    }
    return [input, expected];
  });
}

// topKFrequent: the ranking is chosen first — groups of one or two words, each group's count below
// the one before, the two words of a group in dictionary order — then each word is written out
// its count of times and the words are shuffled.
const TOPK_WORDS = ['ant', 'bee', 'cat', 'dog', 'eel', 'fox', 'gnu', 'hen', 'owl', 'yak'];
function topKTests(random) {
  // Keep single-word cases without drawing them from the same tiny vocabulary in every pack.
  const suffix = digits(random, 9);
  const vocabulary = TOPK_WORDS.map(word => word + suffix);
  const tests = Array.from({ length: 4 }, () => {
    const names = shuffle(random, vocabulary).slice(0, int(random, 1, 6));
    const groups = [];
    for (let at = 0; at < names.length;) {
      const group = names.slice(at, at + int(random, 1, 2));
      groups.push(group.length === 2 && group[1] < group[0] ? [group[1], group[0]] : group);
      at += group.length;
    }
    const ranked = [];
    let count = groups.length + int(random, 0, 2);
    groups.forEach((group, index) => {
      for (const word of group) ranked.push([word, count]);
      count -= count - 1 > groups.length - index - 1 ? int(random, 1, 2) : 1;
    });
    const words = shuffle(random, ranked.flatMap(([word, times]) => Array.from({ length: times }, () => word)));
    const k = int(random, 1, names.length + 2);
    return [[words, k], ranked.slice(0, k).map(([word]) => word)];
  });
  // Performance case: fifteen frequent words with counts chosen high to low (one tie near the
  // cut, in dictionary order); perfWords adds filler words, each at most 11 times.
  const ids = [];
  while (ids.length < 15) { const id = int(random, 0, 19999); if (!ids.includes(id)) ids.push(id); }
  const tieAt = int(random, 7, 11);
  if (`w${ids[tieAt + 1]}` < `w${ids[tieAt]}`) [ids[tieAt], ids[tieAt + 1]] = [ids[tieAt + 1], ids[tieAt]];
  const top = [];
  let count = int(random, 4000, 6000);
  ids.forEach((id, at) => {
    top.push([id, count]);
    if (at !== tieAt) count -= int(random, 1, 150);
  });
  const seed = Math.floor(random() * 2 ** 32);
  return [...shuffle(random, tests), [`${PERF_TOPK}${JSON.stringify({ seed, top })}`, top.slice(0, 10).map(([id]) => `w${id}`)]];
}

const CODING = [
  {
    name: 'parseDuration',
    spec: 'function parseDuration(text): `<정수><단위>` 토큰(단위 h·m·s, 소문자만)을 공백으로 나눈 문자열을 받아 총 초를 돌려준다. 앞뒤·사이 공백 여러 개는 허용한다. 같은 단위가 두 번 나오거나, 모르는 단위, 대문자, 빈 문자열, 숫자 없는 토큰이면 null.',
    tests: durationTests,
  },
  {
    name: 'mergeRanges',
    spec: 'function mergeRanges(list): 정수 닫힌 구간 [a, b] (a <= b) 배열을 받아 겹치거나 맞닿은(b + 1 === 다음 a) 구간을 합쳐 a 오름차순 새 배열로 돌려준다. 입력 배열과 그 안의 구간은 바꾸지 않는다.',
    tests: rangeTests,
  },
  {
    name: 'maskPhone',
    spec: 'function maskPhone(text): 글 속 한국 휴대전화 번호(010·011·016·017·018·019로 시작, 하이픈 있는 3-3/4-4 형식 또는 하이픈 없는 10~11자리)를 가운데 자리만 *로 바꾼 글을 돌려준다(예: 010-1234-5678 → 010-****-5678, 01012345678 → 010****5678). 앞뒤가 숫자인 더 긴 숫자열 안의 일부는 바꾸지 않는다.',
    tests: phoneTests,
  },
];

// Level 2+: edge-heavy specs. Level 3 adds a performance limit checked by the hidden harness.
const HARD_CODING = [
  {
    name: 'parseKoreanAmount',
    spec: 'function parseKoreanAmount(text): 한국어 금액 글을 원 단위 정수로 돌려준다. 숫자는 쉼표 구분 가능, 단위 만(10^4)·억(10^8)을 큰 단위부터 쓸 수 있고(예: "3억 2,500만 원" → 325000000, "1,234원" → 1234, "12만" → 120000), 끝의 "원"과 공백은 있어도 없어도 된다. 소수(예: "1.5만"), 음수, 단위 순서가 거꾸로이거나 같은 단위가 두 번, 숫자 없는 단위, 빈 글이면 null.',
    tests: amountTests,
  },
  {
    name: 'latestStatus',
    spec: 'function latestStatus(events): {id, at, status} 배열(at은 ISO 시각 문자열, 순서 섞임)을 받아 id마다 가장 늦은 at의 status를 담은 객체를 돌려준다. at이 같으면 배열에서 뒤에 나온 것이 이긴다. status가 "void"인 이벤트는 그 id의 그 시각 이전 기록을 지우고, 그 뒤에 기록이 없으면 그 id를 결과에서 뺀다. 입력은 바꾸지 않는다.',
    tests: statusTests,
  },
];
const PERF_CODING = {
  name: 'topKFrequent',
  spec: 'function topKFrequent(words, k): 문자열 배열에서 많이 나온 순서로 k개를 돌려준다. 횟수가 같으면 사전순(작은 것 먼저). k가 서로 다른 낱말 수보다 크면 있는 만큼만. 낱말 20만 개 입력도 CPU 시간 1.5초 미만에 끝나야 한다(채점 프로세스 전체 경과 시간 5초 상한).',
  tests: topKTests,
};

function codingItems(random, count, level = 1) {
  const pool = level === 1 ? CODING : level === 2 ? [...HARD_CODING, ...CODING] : [PERF_CODING, ...HARD_CODING];
  const picked = level === 1 ? shuffle(random, pool).slice(0, count) : [...pool.slice(0, level === 3 ? 1 : 0), ...shuffle(random, pool.slice(level === 3 ? 1 : 0))].slice(0, count);
  return picked.map((task, index) => ({
    id: `code-${index + 1}`,
    kind: 'coding',
    prompt: `JavaScript로 다음 함수를 구현한다. 답은 함수 선언 코드만 문자열로 낸다(import·require·파일·네트워크 사용 금지).\n${task.spec}`,
    answer: { name: task.name, tests: task.tests(random), spread: task.name === 'topKFrequent' },
    answerType: 'code',
  }));
}

// A value-contract ledger: the settled total after a corrected entry (history overwrite), a
// duplicated order line, and a cancellation followed by a new payment. Level adds more traps.
function valueContractItems(random, count, level = 1) {
  return Array.from({ length: count }, (_, index) => {
    const orders = Array.from({ length: 3 + level }, (_, n) => ({ id: `A-${101 + n}`, amount: int(random, 3, 40) * 1000 }));
    const lines = orders.map((order, n) => `${n + 1}. 주문 ${order.id} 결제 ${won(order.amount)}원`);
    let step = lines.length;
    const live = new Map(orders.map((order) => [order.id, order.amount]));
    const overwrite = orders[0];
    const change = int(random, 1, 9) * 1000, down = random() >= 0.5;
    // An amount paid stays above zero.
    const fixed = overwrite.amount + (down && change < overwrite.amount ? -change : change);
    lines.push(`${++step}. 정정: 주문 ${overwrite.id}의 금액은 ${won(fixed)}원이 맞다(앞 기록은 오기).`);
    live.set(overwrite.id, fixed);
    const dup = orders[1];
    lines.push(`${++step}. 주문 ${dup.id} 결제 ${won(dup.amount)}원 (같은 결제 전문이 한 번 더 수신됨, 중복)`);
    const cancelled = orders[2];
    const repay = int(random, 3, 40) * 1000;
    lines.push(`${++step}. 주문 ${cancelled.id} 결제 취소.`, `${++step}. 주문 ${cancelled.id} 재결제 ${won(repay)}원.`);
    live.set(cancelled.id, repay);
    if (level >= 2) {
      const late = orders[3];
      lines.push(`${++step}. 주문 ${late.id} 결제 취소.`);
      live.delete(late.id);
    }
    if (level >= 3) {
      const again = int(random, 3, 40) * 1000;
      lines.push(`${++step}. 정정: ${step - 1}번 취소는 잘못 입력된 것으로 무효다.`);
      live.set(orders[3].id, orders[3].amount);
      lines.push(`${++step}. 주문 ${orders[0].id} 결제 ${won(again)}원 추가 (부분 추가 결제).`);
      live.set(orders[0].id, live.get(orders[0].id) + again);
    }
    const total = [...live.values()].reduce((sum, value) => sum + value, 0);
    return {
      id: `value-${index + 1}`,
      kind: 'value_contract',
      prompt: `결제 기록:\n${lines.join('\n')}\n\n정정·중복·취소를 반영해 지금 유지되는 결제 총액을 원 단위 숫자만(쉼표 없이) 답한다.`,
      answer: String(total),
      answerType: 'number',
    };
  });
}

// `levels` is how many difficulty levels a generator has; a pack at the top level that still
// leaves every candidate at full marks cannot tell them apart.
export const GENERATORS = {
  ocr: { kind: 'ocr', make: ocrItems, levels: 3 },
  doc_fact: { kind: 'doc_judgment', make: docItems, levels: 3 },
  coding: { kind: 'coding', make: codingItems, levels: 3 },
  value_contract: { kind: 'value_contract', make: valueContractItems, levels: 3 },
};
