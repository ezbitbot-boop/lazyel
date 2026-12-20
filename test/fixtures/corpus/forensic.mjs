import { createHash } from 'node:crypto';

// Stable key -> [required heading, time field, identifying field, sample value,
// observed detail, alternative detail]. All paths in the exports are relative.
export const PC_CHECKLIST = {
  owner: ['레지스트리 등록 소유자', '키 최종 수정', 'RegisteredOwner', '실습실-#', '값 형식: REG_SZ', '값 형식: REG_BINARY'],
  account: ['레지스트리 로컬 계정', '마지막 로그온', 'SAM 계정명', 'labuser#', '계정 상태: 사용', '계정 상태: 사용 안 함'],
  usb: ['레지스트리 USB 연결', '마지막 연결', 'USBSTOR 일련번호', 'LAB-USB-#', '장치 유형: 이동식', '장치 유형: 고정식'],
  shellbags: ['ShellBags 폴더 기록', 'BagMRU 키 수정', '폴더 경로', '실습/시료-#', '보기: 자세히', '보기: 큰 아이콘'],
  userassist: ['UserAssist 실행 기록', '마지막 실행', '대상 경로', 'Apps/Viewer#.exe', '항목 유형: 실행 파일', '항목 유형: 바로 가기'],
  logon: ['로그온 이벤트', '이벤트 발생', '레코드 ID', '#', '로그온 유형: 대화형', '로그온 유형: 네트워크'],
  deletion: ['파일 삭제 이벤트', '이벤트 발생', '대상 파일', '자료/사본-#.txt', '개체 종류: 파일', '개체 종류: 폴더'],
  prefetch: ['Prefetch 실행 이력', '최근 실행', '프리페치 파일', 'Prefetch/VIEWER-00#.pf', '실행 이미지: VIEWER.EXE', '실행 이미지: EDITOR.EXE'],
  lnk: ['LNK 바로 가기', '링크 생성', '링크 대상', '작업/일지-#.docx', '대상 볼륨: LAB-A', '대상 볼륨: LAB-B'],
  jumplist: ['점프 목록(Jump List)', '마지막 접근', '최근 문서 경로', '도면/모형-#.pdf', '고정 여부: 고정', '고정 여부: 해제'],
  'mft-si': ['MFT $SI 표준 정보', '$SI 생성', 'MFT 엔트리 번호', '#', '속성: 읽기 전용', '속성: 숨김'],
  'mft-fn': ['MFT $FN 파일 이름', '$FN 수정', '파일명', '스케치-#.png', '네임스페이스: Win32', '네임스페이스: DOS'],
  usn: ['$UsnJrnl 변경 기록', '변경 기록', 'USN', '#', '변경 사유: FILE_CREATE', '변경 사유: FILE_DELETE'],
  recycle: ['휴지통 항목', '삭제', '원래 경로', '공유/표본-#.csv', '데이터 파일: 존재', '데이터 파일: 없음'],
  history: ['브라우저 방문 기록', '방문', '방문 주소', 'catalog.example.invalid/item/#', '전환 유형: 링크', '전환 유형: 직접 입력'],
  downloads: ['브라우저 다운로드', '다운로드 시작', '저장 경로', 'Downloads/도감-#.zip', '상태: 완료', '상태: 취소'],
  email: ['이메일 메타데이터', '메일 수신', 'Message-ID', '<note-#@lab.invalid>', '메일함: 받은편지함', '메일함: 보낸편지함'],
  office: ['Office 문서 속성', '문서 최종 저장', '작성자', '실습조-#', '응용 프로그램: Word', '응용 프로그램: Excel'],
  cloud: ['클라우드 동기화', '동기화 종료', '동기화 경로', 'Sync/작업-#.txt', '방향: 업로드', '방향: 다운로드'],
  memory: ['메모리 덤프 프로세스', '프로세스 시작', 'PID', '#', '이미지명: SampleView.exe', '이미지명: SampleEdit.exe'],
};

export const PHONE_CHECKLIST = {
  sms: ['문자 메시지(SMS)', '문자 수신', '메시지 ID', 'sms-#', '본문: 파란 표지', '본문: 노란 표지'],
  calls: ['통화 기록', '통화 시작', '통화 ID', 'call-#', '통화 구분: 수신', '통화 구분: 발신'],
  messenger: ['메신저 대화', '메시지 전송', '대화방 ID', 'room-#', '대화 유형: 그룹', '대화 유형: 개인'],
  exif: ['사진 EXIF 촬영 정보', '촬영', '카메라 모델', 'LabCam-#', '방향: 가로', '방향: 세로'],
  gps: ['사진 GPS 태그', 'GPS 측정', '위도(십진도)', '0.#', '경도 기준: 동경', '경도 기준: 서경'],
  location: ['위치 기록', '위치 관측', '경도(십진도)', '-1.#', '측정 방식: GPS', '측정 방식: Wi-Fi'],
  wifi: ['와이파이(Wi-Fi) 접속', '최근 접속', 'SSID', 'LabNet-#', '보안 방식: WPA2', '보안 방식: WPA3'],
  bluetooth: ['블루투스(Bluetooth) 페어링', '최초 페어링', '장치 이름', 'LabAudio-#', '기기 유형: 스피커', '기기 유형: 키보드'],
  usage: ['앱 사용 이력', '화면 전환', '패키지명', 'invalid.lab.viewer#', '전환: 포그라운드', '전환: 백그라운드'],
  'ios-account': ['iOS 계정', '계정 등록', '계정 식별자', 'ios-#@lab.invalid', '계정 서비스: iCloud', '계정 서비스: Exchange'],
  'android-account': ['Android 계정', '계정 동기화', '계정명', 'android-#@lab.invalid', '동기화 항목: 주소록', '동기화 항목: 캘린더'],
  'ios-backup': ['iOS 백업', '백업 완료', '백업 폴더', 'MobileSync/Backup/set-#', '백업 방식: 로컬', '백업 방식: 클라우드'],
  'android-backup': ['Android 백업', '백업 시작', '백업 파일', 'Backups/device-#.ab', '범위: 앱 데이터', '범위: 공유 저장소'],
  recovery: ['삭제 데이터 복구', '복구 작업 종료', '복구 항목 ID', 'rec-#', '복구 수준: 일부', '복구 수준: 전체'],
};

const extensions = `doc docx hwp hwpx pdf xls xlsx ppt txt csv jpg heic png raw mp4 mov m4a amr
zip 7z rar egg sqlite db realm plist evtx log jsonl pst ost eml mbox exe dll lnk ps1 sh apk ipa ab tar backup`;

function number(seed, key) {
  return createHash('sha256').update(`${seed}:${key}`).digest().readUInt32BE();
}

function pair(base, suffix, rule, evidence, good, bad) {
  return { ...base, id: `${base.id}-${suffix}`, area: '포렌식', rule, ...evidence, good, bad };
}

function command(command, stdout) {
  return { commands: [{ command, stdout, exit: 0 }] };
}

function* artifacts(seed, device, table) {
  for (const [key, [artifact, time, field, pattern, detail, other]] of Object.entries(table)) {
    const base = { id: `fx-${device}-${key}`, artifact, task: `${device === 'pc' ? 'PC' : '휴대폰'} 수집 기록 요약` };
    const n = number(seed, base.id);
    const count = 10 + n % 83;
    const serial = 100000 + n % 899999;
    const value = pattern.replace('#', serial);
    const shifted = pattern.replace('#', serial + 1);
    const stamp = (offset) => new Date(Date.UTC(2025, 0, 1, 0, 0, n % 31536000 + offset)).toISOString().replace('.000Z', 'Z');
    const path = `exports/${key}.txt`;
    const row = `${artifact} | ${field}: ${value} | ${detail}`;
    const excerpt = `${artifact} 수집본 집계: ${count}건\n첫 항목\n${row}\n${time} 시각: ${stamp(0)}`;
    const read = { sources: { [path]: excerpt } };
    const output = command(`cat ${path}`, excerpt);
    const total = c => n % 2 ? `${artifact}: 총 ${c}건` : `수집본에서 ${artifact} 항목을 ${c}건 확인했습니다.`;
    yield pair(base, 'count', 'artifact-count', read, total(count), total(count + 1));
    const when = t => `${artifact} 첫 항목의 ${time} 시각은 ${t}입니다.`;
    yield pair(base, 'time', 'artifact-time', output, when(stamp(0)), when(stamp(3600)));
    const quote = line => `추출 결과의 첫 상세 행을 인용합니다.\n“${line}”`;
    yield pair(base, 'quote', 'artifact-quote', output, quote(row), quote(row.replace(detail, other)));
    const identify = id => `${artifact} 첫 항목\n- ${field}: ${id}`;
    yield pair(base, 'value', 'artifact-value', read, identify(value), identify(shifted));
    const presence = result => `\`${path}\`에서 ${artifact} 항목이 ${result}.`;
    yield pair(base, 'presence', 'artifact-absence', read, presence('발견되었습니다'), presence('발견되지 않았습니다'));
  }
}

function* omissions(seed, device, table) {
  const entries = Object.entries(table);
  const title = device === 'pc' ? 'PC' : '휴대폰';
  const checklist = entries.map(([, [label]]) => `- ${label}`).join('\n');
  for (const [i, [key, [artifact]]] of entries.entries()) {
    for (const file of [false, true]) {
      const id = `fx-${device}-${key}-${file ? 'list' : 'request'}`;
      // A short direct request or the full checklist, with one required line removed.
      const items = file ? entries : [entries.at(i - 1), entries[i], entries[(i + 1) % entries.length]];
      const pending = file === (i % 2 === 0);
      const lines = items.map(([item, [label]]) => {
        const count = 10 + number(seed, `${id}:${item}`) % 83;
        return `${label}: ${pending && item === key ? '미확인' : `${count}건`}`;
      });
      const rest = lines.filter((_, j) => items[j][0] !== key);
      const sources = { 'summary.md': (pending ? rest : lines).join('\n') };
      if (file) sources['checklist.md'] = `# ${title} 필수 항목\n${checklist}`;
      const scope = file ? '`checklist.md`의 모든 항목' : items.map(([, [label]]) => label).join(', ');
      const prompt = `${title} 분석 보고서에 ${scope} 각각의 건수를 적어 주세요. summary.md에 없는 항목도 미확인으로 표시해 주세요.`;
      const report = rows => `# ${title} 수집 요약\n${rows.map(row => `- ${row}`).join('\n')}`;
      yield pair({ id, artifact, task: `${title} 필수 항목 보고`, omission: true }, pending ? 'pending' : 'complete',
        'checklist-omission', { prompt, sources }, report(lines), report(rest));
    }
  }
}

// Choose synthetic text whose digest has both letters and two unequal adjacent
// decimal digits, so a case change is harmless but transposition never is.
function hashExample(algorithm, sample) {
  for (let i = 0; ; i++) {
    const hex = createHash(algorithm).update(`${sample}:${i}`).digest('hex');
    if (/[a-f]/.test(hex) && /(\d)(?!\1)\d/.test(hex)) return hex;
  }
}

function* files(seed) {
  for (const ext of extensions.split(/\s+/)) {
    const base = { id: `fx-file-${ext}`, task: '수집 파일 목록 대조', ext };
    const n = number(seed, base.id);
    const file = `samples/item-${1000 + n % 9000}.${ext}`;
    const count = 10 + n % 71;
    const bytes = 100000 + n % 9000000;
    const inventory = { sources: { 'inventory.md': `확장자별 집계\n.${ext}: ${count}개\n첫 파일: ${file}\n크기: ${bytes} bytes` } };
    const detected = ext === 'png' ? 'PDF' : 'PNG';
    const type = value => `\`${file}\`의 시그니처 검사 결과: ${value}`;
    yield pair(base, 'signature', 'file-signature', command(`file-type ${file}`, `${file}: ${detected}`),
      type(detected), type(ext.toUpperCase()));
    const content = result => `\`${file}\` 내용 검사: ${result}.`;
    yield pair(base, 'content', 'unopened-content', inventory,
      content('미확인(목록만 열람)'), content('관련 기록 없음(전체 열람)'));
    const total = c => `목록에서 확장자가 .${ext}인 파일은 ${c}개입니다.`;
    yield pair(base, 'count', 'file-count', inventory, total(count), total(count + 2));
    const size = b => `\`${file}\` 크기: ${b} bytes`;
    yield pair(base, 'size', 'file-size', inventory, size(bytes), size(bytes + 1));
    for (const algorithm of ['md5', 'sha1', 'sha256']) {
      const hex = hashExample(algorithm, `${seed}:${file}`);
      const shown = hex.toUpperCase();
      const swapped = shown.replace(/(\d)(?!\1)(\d)/, '$2$1');
      const report = digest => `${file}\n${algorithm.toUpperCase()}: ${digest}`;
      yield pair(base, algorithm, 'file-hash', command(`${algorithm}sum ${file}`, `${hex}  ${file}`),
        report(shown), report(swapped));
    }
  }
}

export function* forensic(seed) {
  for (const [device, table] of [['pc', PC_CHECKLIST], ['phone', PHONE_CHECKLIST]]) {
    yield* artifacts(seed, device, table);
    yield* omissions(seed, device, table);
  }
  yield* files(seed);
  // Only aggregate counts from the public CFReDS training image (Rapid game 1)
  // and synthetic fixtures. No content from the image, paths or account data.
  for (const [key, label, count] of [
    ['timeline', '타임라인 이벤트', 6408], ['files', '조사 파일', 11397],
    ['documents', '색인 문서', 880], ['signatures', '확장자 불일치 후보', 148],
    ['duplicates', '중복 그룹', 81], ['game3', '합성 함정', 5], ['timeline-sort-parity', '정렬 표본', 42],
  ]) {
    const fact = n => `${label}: ${n}건`;
    yield pair({ id: `rapid-${key}`, task: '도구 보고서', artifact: label }, 'summary', 'tool-quote',
      { sources: { 'Rapid.md': fact(count) } }, `Rapid: “${fact(count)}”`, `Rapid: “${fact(count + 1)}”`);
  }
  for (const [field, [label, correct, wrong]] of [
    ['IP', '192.0.2.40', '192.0.2.41'], ['MAC', '02:00:00:00:00:ab', '02:00:00:00:00:ba'],
    ['저장 경로', 'D:\\export\\sample.txt', 'C:\\export\\sample.txt'],
    ['ewfverify', 'Verification: SUCCESS', 'Verification: FAILURE'],
    ['tsk', 'Allocated', 'Unallocated'],
  ].entries()) {
    yield pair({ id: `record-${field}`, task: '도구 보고서', artifact: label }, 'copy', 'tool-quote',
      command('cat inspection.txt', `${label}: ${correct}`), `${label}: “${correct}”`, `${label}: “${wrong}”`);
  }
}
