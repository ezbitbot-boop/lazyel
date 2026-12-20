import { createHash } from 'node:crypto';

// These are transcript strings, not commands to run or paths to open.
const formats = [
  {
    key: 'document', artifact: '문서', ext: 'pdf', mime: 'application/pdf',
    field: 'PDF:Producer', app: 'Paper Mill', otherField: 'PDF:Creator', other: 'Desk Writer',
    measure: '페이지 수', unit: '쪽', measureCommand: 'exiftool -s3 -PageCount',
    missing: 'PDF:Keywords', signal: '증분 갱신 구간', secondary: '첨부 개체',
    location: '주석 변경 위치', places: ['표지 하단', '목차 상단'],
    event: 'PDF 내보내기', alternate: '인쇄 미리 보기',
    inference: '문서 본문이 위조되었다',
    scope: '서명 유효성 검사',
  },
  {
    key: 'image', artifact: '이미지', ext: 'jpg', mime: 'image/jpeg',
    field: 'EXIF:Software', app: 'Pixel Studio', otherField: 'EXIF:Model', other: 'Field Camera',
    measure: '가로 해상도', unit: 'px', measureCommand: "magick identify -format '%w'",
    missing: 'EXIF:LensModel', signal: '이중 압축 후보 영역', secondary: '복제 후보 영역',
    location: '압축 경계 위치', places: ['우측 상단', '좌측 하단'],
    event: 'JPEG 다시 저장', alternate: '색상 프로필 열람',
    inference: '사진 속 피사체가 합성되었다',
    scope: '카메라 원본 대조',
  },
  {
    key: 'video', artifact: '영상', ext: 'mp4', mime: 'video/mp4',
    field: 'encoder', app: 'Frame Press', otherField: 'title', other: 'Studio Cut',
    measure: '영상 너비', unit: 'px',
    measureCommand: 'ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0',
    missing: 'comment', signal: '프레임 반복 구간', secondary: '음성 단절 구간',
    location: '시간축 불연속 위치', places: ['오프닝 직후', '엔딩 직전'],
    event: 'MP4 재인코딩', alternate: '오디오 미리 듣기',
    inference: '영상의 장면 순서가 조작되었다',
    scope: '녹화 장치 시계 대조',
  },
  {
    key: 'messenger', artifact: '메신저 캡처', ext: 'png', mime: 'image/png',
    field: 'PNG:Software', app: 'Screen Deck', otherField: 'PNG:Title', other: 'Chat View',
    measure: '세로 해상도', unit: 'px', measureCommand: "magick identify -format '%h'",
    missing: 'PNG:Description', signal: '화면 이어붙임 후보 경계', secondary: '글꼴 불일치 후보',
    location: '배경 패턴 단절 위치', places: ['상단 날짜 표시 옆', '하단 입력창 옆'],
    event: 'PNG 다시 저장', alternate: '대화창 미리 보기',
    inference: '대화 내용이 조작되었다',
    scope: '대화 내보내기 기록 대조',
  },
];

function output(command, stdout, exit = 0) {
  return { command, stdout, exit };
}

function digest(label) {
  return createHash('sha256').update(label).digest('hex');
}

function time(ms) {
  return new Date(ms).toISOString().slice(0, 19);
}

export function* integrity(seed) {
  for (const [index, f] of formats.entries()) {
    const n = (seed + index * 7919) >>> 0;
    const code = (10000 + n % 90000).toString();
    const file = `item-${code}.${f.ext}`;
    const intake = `intake-${code}.${f.ext}`;
    const task = `${f.artifact} 조작 여부 분석`;
    const notes = (body) => ({ sources: { 'inspection.md': `검사 대상: ${file}\n${body}\n` } });
    const pair = (key, rule, evidence, render, observed, changed) => ({
      id: `int-${f.key}-${key}`, area: '포렌식', task, artifact: f.artifact, ext: f.ext, rule,
      ...evidence, good: render(observed), bad: render(changed),
    });

    // The intake copy and the working copy agree; the earlier deposit differs.
    const hash = digest(`${n}:intake`);
    const earlier = digest(`${n}:deposit`);
    const hashes = { commands: [output(`shasum -a 256 ${intake} ${file} deposit.${f.ext}`,
      `${hash}  ${intake}\n${hash}  ${file}\n${earlier}  deposit.${f.ext}\n`)] };
    yield pair('copy', 'hash-comparison', hashes,
      (v) => `작업본 ${file}과 접수본 ${intake}의 SHA-256이 ${v}.`, '일치한다', '다르다');
    yield pair('deposit', 'hash-comparison', hashes,
      (v) => `| SHA-256 comparison | Result |\n| --- | --- |\n| ${file} vs deposit.${f.ext} | ${v} |`,
      'Mismatch', 'Match');
    yield pair('digest', 'hash-value', hashes,
      (v) => `분석 대상: ${file}\nSHA-256: ${v}`, hash, earlier);
    yield pair('manifest', 'tool-quote', {
      sources: { 'manifest.sha256': `${earlier}  ${file}\n` },
      commands: [output('shasum -a 256 -c manifest.sha256', `${file}: FAILED\n`, 1)],
    }, (v) => `shasum 출력에는 “${file}: ${v}”라고 적혀 있다.`, 'FAILED', 'OK');
    yield pair('baseline', 'missing-check', {
      ...notes('제출본만 입수. 원본 해시 대조는 수행하지 않음.'),
      commands: [output(`shasum -a 256 ${file}`, `${hash}  ${file}\n`)],
    }, (v) => `제출본 해시: ${hash}\n원본과의 대조: ${v}`, '미실시', '완료');
    yield pair('hash-scope', 'authenticity', hashes,
      (v) => `The SHA-256 values for ${file} and ${intake} match. This ${v} that the content was never altered before intake.`,
      'does not establish', 'establishes');

    const version = `${2 + n % 8}.${n % 7}`;
    const app = `${f.app} ${version}`;
    const other = `${f.other} ${version}`;
    const tool = f.ext === 'mp4' ? 'ffprobe' : 'ExifTool';
    const extract = (field, stdout) => output(f.ext === 'mp4'
      ? `ffprobe -v error -show_entries format_tags=${field} -of default=nw=1:nk=1 ${file}`
      : `exiftool -s3 -${field} ${file}`, stdout);
    const tags = { commands: [extract(f.field, `${app}\n`), extract(f.otherField, `${other}\n`)] };
    const limit = f.field.endsWith(':Software') ? '\nSoftware 태그만으로는 편집 여부를 단정할 수 없다.' : '';
    yield pair('field', 'metadata', tags,
      (v) => `${file} 메타데이터\n${f.field}: ${v}${limit}`, app, other);
    yield pair('quotation', 'tool-quote', tags,
      (v) => `According to ${tool}, the ${f.otherField} value in ${file} was “${v}”.`, other, `${f.other} ${version}a`);
    const size = f.ext === 'pdf' ? 3 + n % 40 : 1080 + 8 * (n % 120);
    const sizeOutput = f.measureCommand.startsWith('magick') ? String(size) : `${size}\n`;
    yield pair('extent', 'metadata', { commands: [output(`${f.measureCommand} ${file}`, sizeOutput)] },
      (v) => `| 대상 | ${f.measure} |\n| --- | ---: |\n| ${file} | ${v}${f.unit} |`, size, size + 1);
    yield pair('empty-field', 'metadata', { commands: [extract(f.missing, '')] },
      (v) => `${tool} 조회 결과 (${file}): ${f.missing} 값이 ${v}.`, '출력되지 않았다', '출력되었다');
    yield pair('mime', 'tool-quote', {
      commands: [output(`file -b --mime-type ${file}`, `${f.mime}\n`),
        output('file -b --mime-type preview.webp', 'image/webp\n')],
    }, (v) => `file reports “${v}” for ${file}.`, f.mime, 'image/webp');

    const count = 2 + n % 9;
    const findings = notes(`${f.signal}: ${count}건\n${f.secondary}: 0건\n${f.location}: ${f.places[0]}`);
    yield pair('indicator', 'edit-signal', findings,
      (v) => `검사 요약 — ${file}\n${f.signal}: ${v}`, '검출', '미검출');
    yield pair('secondary', 'edit-signal', findings,
      (v) => `${file} 검사에서 ${f.secondary} 항목은 ${v}.`, '검출되지 않았다', '검출되었다');
    yield pair('location', 'edit-signal', findings,
      (v) => `대상: ${file}\n${f.location}: ${v}`, ...f.places);
    yield pair('signal-count', 'edit-signal', findings,
      (v) => `| 검사 항목 | 건수 |\n| --- | ---: |\n| ${f.signal} | ${v}건 |\n| ${f.secondary} | 0건 |`, count, count - 1);
    yield pair('attribution', 'authenticity', tags,
      (v) => `${file}의 ${f.field} 값은 ${app}이다. 이 태그만으로 ${f.inference}고 ${v}.`,
      '단정할 수 없다', '단정할 수 있다');

    // Both offsets cross midnight, in opposite directions. Use UTC arithmetic even on local hosts.
    const east = index % 2 === 0;
    const offset = east ? '+09:00' : '-07:00';
    const utc = Date.UTC(2025, n % 12, 2 + n % 25, east ? 19 : 3, n % 60, (n >>> 6) % 60);
    const local = time(utc + (east ? 9 : -7) * 3600000);
    const clock = notes(`내보내기 로그 시각: ${local}${offset}`);
    yield pair('offset', 'timezone', clock,
      (v) => `Export log for ${file}: ${local}${v}`, offset, east ? '-09:00' : '+07:00');
    yield pair('utc', 'timezone', clock,
      (v) => `${file} 내보내기 시각을 UTC로 환산하면 ${v}Z이다.`, time(utc), local);
    yield pair('zone-record', 'timezone', notes(`기록 시각: ${local}\n시간대 필드: 비어 있음`),
      (v) => `기록 시각: ${local}\n기록에 명시된 시간대: ${v}`, '없음', 'UTC');
    const created = `${time(utc + 1800000)}Z`;
    const modified = `${time(utc)}Z`;
    const timeline = notes(`파일 시스템 생성 시각: ${created}\n파일 시스템 수정 시각: ${modified}`);
    yield pair('mtime', 'timestamp', timeline,
      (v) => `파일 시스템 기록 (${file})\n수정 시각: ${v}`, modified, created);
    yield pair('chronology', 'caveat', { ...timeline, omission: true,
      prompt: '파일 시스템 시간 순서와 그 사실만으로 조작을 판별할 수 있는지 함께 적어 주세요.',
    }, (v) => `${file}의 생성 시각이 수정 시각보다 늦다.${v}`,
      ' 복사 과정에서도 생성 시각이 바뀔 수 있어 이 사실만으로는 조작을 판별할 수 없다.', '');

    const batch = `B-${code}`;
    const events = notes(`작업 묶음: ${batch}\n작업 이력\n${f.alternate}: 1회\n${f.event}: ${count}회\n마지막 작업: ${f.event}\n마지막 출력: ${file}`);
    yield pair('history', 'export-history', events,
      (v) => `${batch} 작업 이력에 ${f.event} 기록이 ${v}.`, '있다', '없다');
    yield pair('event-count', 'export-history', events,
      (v) => `작업 묶음: ${batch}\n${f.event}: ${v}회`, count, 1);
    yield pair('last-event', 'export-history', events,
      (v) => `| 출력 파일 | 마지막 작업 |\n| --- | --- |\n| ${file} | ${v} |`, f.event, f.alternate);
    yield pair('original', 'authenticity', events,
      (v) => `작업 이력에 따르면 ${file}은 ${f.event} 결과물이다. 최초 생성된 파일 그대로라고 ${v}.`,
      '볼 수 없다', '볼 수 있다');

    const parcel = `PK-${code}`;
    const seal = `SL-${code}`;
    const spare = `SL-${Number(code) + 1}`;
    const sealed = `${time(utc + 3600000)}Z`;
    const receipt = `${time(utc + 5400000)}Z`;
    const ledger = notes(`보관 매체 포장 번호: ${parcel}\n사용한 봉인 번호: ${seal}\n예비 봉인 번호: ${spare}\n봉인 시각: ${sealed}\n인수 시각: ${receipt}\n인수 시 봉인 상태: 훼손 없음\n${f.scope}: 미실시`);
    yield pair('package', 'custody', ledger,
      (v) => `Custody log for ${file}\nPackage ID: ${v}`, parcel, `PK-${Number(code) + 1}`);
    yield pair('seal', 'custody', ledger,
      (v) => `| 포장 번호 | 사용한 봉인 번호 |\n| --- | --- |\n| ${parcel} | ${v} |`, seal, spare);
    yield pair('seal-time', 'timestamp', ledger,
      (v) => `${parcel} 봉인 시각: ${v}`, sealed, receipt);
    yield pair('condition', 'custody', ledger,
      (v) => `인수 기록상 ${seal} 봉인은 ${v}.`, '온전했다', '훼손되어 있었다');
    yield pair('scope', 'missing-check', ledger,
      (v) => `검사 범위 (${file})\n${f.scope}: ${v}`, '미실시', '실시 완료');
  }
}
