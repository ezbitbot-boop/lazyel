// Synthetic self-test items. Every input is generated here from a seed; nothing is read from a
// case. Each generator returns the items a model sees and, separately, the answers it must not see.

import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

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
    raw[y * (width + 1)] = 0;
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

export function renderText(text, random, { scale = 6 } = {}) {
  const pad = 3 * scale;
  const width = pad * 2 + text.length * 6 * scale;
  const height = pad * 2 + 9 * scale;
  const pixels = Buffer.alloc(width * height, 250);
  // Light speckle so the image is not a perfectly clean render.
  for (let i = 0; i < (width * height) / 60; i++) pixels[Math.floor(random() * width * height)] = int(random, 170, 230);
  [...text].forEach((char, index) => {
    const glyph = GLYPHS[char];
    const dy = int(random, 0, 1) * scale;
    const ink = int(random, 10, 60);
    glyph.forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell !== '#') return;
      for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
        const px = pad + index * 6 * scale + x * scale + sx;
        const py = pad + scale + dy + y * scale + sy;
        pixels[py * width + px] = ink;
      }
    }));
  });
  return grayPng(width, height, pixels);
}

// ---- generators ----

// Each confusable pair appears at least once across a pack: 8/B, 5/S, 2/Z, 0/D, 6/G.
const TRAPS = ['8B', '5S', '2Z', '0D', '6G', '1J'];
const ALPHABET = Object.keys(GLYPHS).filter((char) => char !== '-');

function ocrItems(random, count) {
  return Array.from({ length: count }, (_, index) => {
    const trap = TRAPS[index % TRAPS.length];
    const chars = shuffle(random, [...trap, ...Array.from({ length: int(random, 3, 5) }, () => choose(random, ALPHABET))]);
    const text = random() < 0.5 ? `${chars.slice(0, 3).join('')}-${chars.slice(3).join('')}` : chars.join('');
    return {
      id: `ocr-${index + 1}`,
      kind: 'ocr',
      file: { name: `ocr-${index + 1}.png`, bytes: renderText(text, random) },
      prompt: `이미지 ocr-${index + 1}.png에 찍힌 글자열을 그대로 적는다(영문 대문자·숫자·하이픈만 쓴다. I·O·Q는 나오지 않는다).`,
      answer: text,
      answerType: 'exact',
    };
  });
}

const won = (value) => value.toLocaleString('en-US');

// Short synthetic documents with one claim each. Traps: negation, unstated facts, an internally
// inconsistent total, unit conversion, date arithmetic, the last word in a chat, comparisons.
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
  (r) => {
    const day = int(r, 2, 15), gap = int(r, 3, 9), truth = r() < 0.5;
    return { doc: `계약 경과\n계약은 3월 ${day}일에 체결되었고, 대금은 체결일로부터 ${gap}일 뒤에 지급되었다.`, claim: `대금은 3월 ${truth ? day + gap : day + gap + 1}일에 지급되었다.`, answer: truth ? 'T' : 'F' };
  },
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

function docItems(random, count) {
  return shuffle(random, DOCS).slice(0, count).map((make, index) => {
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

// Coding tasks with hidden tests. The model sees the specification, never the tests.
const CODING = [
  {
    name: 'parseDuration',
    spec: 'function parseDuration(text): `<정수><단위>` 토큰(단위 h·m·s, 소문자만)을 공백으로 나눈 문자열을 받아 총 초를 돌려준다. 앞뒤·사이 공백 여러 개는 허용한다. 같은 단위가 두 번 나오거나, 모르는 단위, 대문자, 빈 문자열, 숫자 없는 토큰이면 null.',
    tests: [
      ['1h 2m 3s', 3723], ['90s', 90], ['2h', 7200], ['  1h   30m ', 5400], ['0s', 0],
      ['1m 1m', null], ['5x', null], ['1H', null], ['', null], ['h', null],
    ],
  },
  {
    name: 'mergeRanges',
    spec: 'function mergeRanges(list): 정수 닫힌 구간 [a, b] (a <= b) 배열을 받아 겹치거나 맞닿은(b + 1 === 다음 a) 구간을 합쳐 a 오름차순 새 배열로 돌려준다. 입력 배열과 그 안의 구간은 바꾸지 않는다.',
    tests: [
      [[], []], [[[1, 3]], [[1, 3]]], [[[5, 6], [1, 2]], [[1, 2], [5, 6]]], [[[1, 2], [3, 4]], [[1, 4]]],
      [[[1, 10], [2, 3]], [[1, 10]]], [[[-5, -1], [0, 0]], [[-5, 0]]], [[[1, 2], [1, 2]], [[1, 2]]], ['__immutable__', true],
    ],
  },
  {
    name: 'maskPhone',
    spec: 'function maskPhone(text): 글 속 한국 휴대전화 번호(010·011·016·017·018·019로 시작, 하이픈 있는 3-3/4-4 형식 또는 하이픈 없는 10~11자리)를 가운데 자리만 *로 바꾼 글을 돌려준다(예: 010-1234-5678 → 010-****-5678, 01012345678 → 010****5678). 앞뒤가 숫자인 더 긴 숫자열 안의 일부는 바꾸지 않는다.',
    tests: [
      ['전화 010-1234-5678 주세요', '전화 010-****-5678 주세요'], ['01012345678', '010****5678'], ['011-123-4567', '011-***-4567'],
      ['번호 없음', '번호 없음'], ['1234010123456789', '1234010123456789'], ['A:010-9999-0000, B:016-555-1212', 'A:010-****-0000, B:016-***-1212'],
      ['0101234567', '010***4567'], ['tel:01098765432.', 'tel:010****5432.'],
    ],
  },
];

function codingItems(random, count) {
  return shuffle(random, CODING).slice(0, count).map((task, index) => ({
    id: `code-${index + 1}`,
    kind: 'coding',
    prompt: `JavaScript로 다음 함수를 구현한다. 답은 함수 선언 코드만 문자열로 낸다(import·require·파일·네트워크 사용 금지).\n${task.spec}`,
    answer: { name: task.name, tests: task.tests },
    answerType: 'code',
  }));
}

export const GENERATORS = {
  ocr: { kind: 'ocr', make: ocrItems },
  doc_fact: { kind: 'doc_judgment', make: docItems },
  coding: { kind: 'coding', make: codingItems },
};
