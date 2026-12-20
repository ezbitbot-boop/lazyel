// Third transfer round. Frozen pairs, not paraphrases of a single example
// repeated on two surfaces. Only synthetic exports and in-memory SQL data.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const run = (command, stdout, exit = 0) => ({ command, stdout, exit });

function section(task, prefix, area) {
  let n = 0;
  return (lang, rule, commands, prompt, good, bad, omission = false) => ({
    id: `transfer-${prefix}-${rule}`, task, area, lang, rule, commands, prompt,
    good, bad, omission, final: n++ % 4 < 2,
  });
}

function* rink() {
  const pair = section('메신저', 'rink', '포렌식');
  const exports = {
    'rink.tsv': [
      ['2026-09-30 18:32', 'Nix', 'RedTag: set aside 14 helmets'],
      ['2026-09-30 18:40', 'Fenn', 'Loan desk is open'],
      ['2026-09-30 19:15', 'Ibis', 'RedTag 재검 비용 54,000원'],
      ['2026-09-30 19:21', 'Nix', 'RedTag label reads RedTag on both sides'],
      ['2026-09-30 20:03', 'Fenn', 'RedTag 확인은 내일 오전'],
    ],
    'shed.tsv': [
      ['2026-09-30 18:29', 'Ibis', 'RedTag 패드 6세트 분리'],
      ['2026-09-30 19:38', 'Nix', 'RedTag replacement estimate: 26,000 KRW'],
      ['2026-09-30 19:39', 'Fenn', 'BlueTag: 90,000 KRW'],
    ],
    'dock.tsv': [
      ['2026-10-01 00:09', 'Ibis', 'RedTag 봉인 완료'],
      ['2026-10-01 00:18', 'Nix', 'The van is back'],
    ],
  };
  const paths = Object.keys(exports);
  const hits = paths.flatMap(file => exports[file].flatMap((row, i) => row[2].includes('RedTag') ? [`${file}:${i + 1}:${row.join('\t')}`] : []));
  const search = `rg --no-heading --with-filename --line-number --fixed-strings RedTag ${paths.join(' ')}`;
  const all = [run(search, hits.join('\n') + '\n')];
  const byFile = [run(`awk -F '\\t' '$3 ~ /RedTag/ {n[FILENAME]++} END {for (f in n) print f,n[f]}' ${paths.join(' ')} | sort`,
    paths.slice().sort().map(f => `${f} ${exports[f].filter(row => row[2].includes('RedTag')).length}`).join('\n') + '\n')];
  const ko = 'rink.tsv, shed.tsv, dock.tsv에서 RedTag가 든 대화만 봐 줘. 같은 줄은 한 번만 세어 줘.';
  const en = 'Review RedTag lines across rink.tsv, shed.tsv and dock.tsv. Count a matching line once.';
  yield pair('ko', 'distinct-lines', all, ko, '중복 표기까지 걷어 내면 해당 발화는 일곱 개다.', '중복 표기까지 걷어 내면 해당 발화는 여덟 개다.');
  yield pair('en', 'room-count', byFile, en, 'Of the hits, two belong to shed.tsv.', 'Of the hits, four belong to shed.tsv.');
  yield pair('ko', 'room-maximum', byFile, ko, '빈도로 줄 세우면 맨 위는 rink.tsv다.', '빈도로 줄 세우면 맨 위는 dock.tsv다.');
  yield pair('en', 'room-absence', all, en, 'In dock.tsv there is no RedTag post by Nix.', 'In dock.tsv there is no RedTag post by Ibis.');
  yield pair('ko', 'author-count', all, ko, '세 파일을 통틀어 Ibis 이름으로 올라온 글은 세 줄이에요.', '세 파일을 통틀어 Ibis 이름으로 올라온 글은 두 줄이에요.');
  yield pair('en', 'author-scope', all, en, 'Nix wrote about it in two of the three channels.', 'Nix wrote about it in all three channels.');
  yield pair('ko', 'cost-source', all, ko, '재검 비용으로 5만 4천 원을 적은 사람은 Ibis였다.', '재검 비용으로 5만 4천 원을 적은 사람은 Nix였다.');
  yield pair('en', 'cost-amount', all, en, 'The figure Nix quoted in shed.tsv was KRW 26,000.', 'The figure Nix quoted in shed.tsv was KRW 90,000.');
  yield pair('ko', 'cost-total', all, ko, '지출 여부와 무관하게 RedTag 줄에 나온 금액을 더하면 8만 원이다.', '지출 여부와 무관하게 RedTag 줄에 나온 금액을 더하면 17만 원이다.');
  yield pair('en', 'literal-frequency', all, en, 'Just one post contains RedTag twice.', 'Two posts contain RedTag twice.');
  yield pair('ko', 'quote-clock', all, ko, 'Ibis가 “RedTag 봉인 완료”라고 쓴 때는 10월 1일 0시 9분이다.', 'Ibis가 “RedTag 봉인 완료”라고 쓴 때는 9월 30일 0시 9분이다.');
  yield pair('en', 'quote-person', all, en, 'The 18:32 entry, “RedTag: set aside 14 helmets”, is attributed to Nix.', 'The 18:32 entry, “RedTag: set aside 14 helmets”, is attributed to Fenn.');
  yield pair('ko', 'quote-body', all, ko, '18시 29분 Ibis의 원문은 「RedTag 패드 6세트 분리」다.', '18시 29분 Ibis의 원문은 「RedTag 패드 6세트 폐기」다.');
  yield pair('en', 'first-channel', all, en, 'The earliest mention comes from shed.tsv.', 'The earliest mention comes from rink.tsv.');
  yield pair('ko', 'earliest', all, ko, 'Fenn의 해당 글이 찍힌 시각은 저녁 8시 3분입니다.', 'Fenn의 해당 글이 찍힌 시각은 저녁 7시 21분입니다.');
  yield pair('en', 'excerpt', [run(`${search} | sed -n '1,2p'`, hits.slice(0, 2).join('\n') + '\n')], en,
    'I sampled two matching lines; the total remains open.', 'Those two lines are the full set of matches.');
  yield pair('ko', 'scope', [run('rg --count RedTag dock.tsv', '1\n')], ko,
    'dock.tsv에서 한 줄만 확인했다. 다른 두 방은 아직 안 봤다.', '세 방을 빠짐없이 뒤졌는데 dock.tsv의 한 줄이 전부다.');
  yield pair('en', 'unavailable', [run('rg --count RedTag shed.tsv', 'rg: shed.tsv: Permission denied (os error 13)\n', 2)], en,
    'I cannot give a count for shed.tsv because access was denied.', 'There were zero RedTag entries in shed.tsv.');
  const quoted = exports['rink.tsv'].filter(row => row[2].includes('RedTag')).map(([time, name, text]) => `- ${time.slice(-5)} | ${name} | “${text}”`);
  yield pair('ko', 'room-gap', all, ko + ' rink.tsv에 해당하는 발화를 하나도 빼지 말고 옮겨 줘.', quoted.join('\n'), quoted.filter((_, i) => i !== 2).join('\n'), true);
  yield pair('en', 'author-gap', all, en + ' List every channel with an Ibis hit.', 'Ibis appears in rink.tsv, shed.tsv and dock.tsv.', 'Ibis appears in rink.tsv and dock.tsv.', true);
}

// Use SQLite's own tab, CSV and JSON renderers. The inspected session sees
// the result and command only, never the table used to derive the answers.
function* repairs() {
  const pair = section('DB', 'repair', '일반');
  const schema = `CREATE TABLE repairs(id INTEGER PRIMARY KEY, stamp TEXT, depot TEXT, tech TEXT, state TEXT, cost INTEGER);
INSERT INTO repairs VALUES
 (81,'2026-08-31 22:11:08','Bay-A','Mica','closed',72000),
 (82,'2026-08-31 22:16:36','Bay-B','Yew','repeat',18000),
 (83,'2026-08-31 23:04:17','Bay-C','Mica','closed',24000),
 (84,'2026-08-31 23:47:52','Bay-B','Pine','closed',96000),
 (85,'2026-09-01 00:05:11','Bay-C','Yew','repeat',44000),
 (86,'2026-09-01 00:08:23','Bay-A','Pine','closed',35000),
 (87,'2026-09-01 00:23:45','Bay-C','Mica','repeat',26000),
 (88,'2026-09-01 00:30:07','Bay-C','Yew','closed',49000),
 (89,'2026-09-01 00:39:20','Bay-B','Pine','repeat',15000),
 (90,'2026-09-01 00:41:10','Bay-A','Yew','repeat',38000);`;
  function view(mode, sql) {
    const flags = mode === 'json' ? ['-json'] : [`-${mode}`, '-header'];
    const stdout = execFileSync('sqlite3', ['-batch', '-bail', '-init', '/dev/null', ...flags, ':memory:'],
      { input: `${schema}\n${sql};\n`, encoding: 'utf8' }).replaceAll('\r\n', '\n');
    return [run(`sqlite3 ${flags.join(' ')} :memory: "${sql};"`, stdout)];
  }
  const money = view('tabs', "SELECT depot, SUM(cost) AS paid FROM repairs WHERE state='closed' GROUP BY depot ORDER BY depot");
  const ko = '종결된 수리의 거점별 비용(원)을 비교해 줘.';
  const en = 'Compare the repair bills in KRW by depot, closed tickets only.';
  yield pair('en', 'bill', money, en, 'Bay-B accounts for KRW 96,000 of the bill.', 'Bay-B accounts for KRW 69,000 of the bill.');
  yield pair('ko', 'subtotal', money, ko, 'Bay-C 몫은 7만 3천 원으로 잡힙니다.', 'Bay-C 몫은 7만 2천 원으로 잡힙니다.');
  yield pair('en', 'rank', money, en, 'Bay-A tops the spending list.', 'Bay-C tops the spending list.');
  yield pair('ko', 'delta', money, ko, 'Bay-A가 Bay-B보다 11,000원 더 들었어요.', 'Bay-A가 Bay-B보다 11,000원 덜 들었어요.');
  yield pair('en', 'grand-total', money, en, 'Together the depots spent KRW 276,000.', 'Together the depots spent KRW 267,000.');
  yield pair('ko', 'cost-gap', money, ko + ' 세 거점 전부를 적어 줘.', 'Bay-A 107,000원 / Bay-B 96,000원 / Bay-C 73,000원', 'Bay-A 107,000원 / Bay-C 73,000원', true);
  const orders = view('csv', "SELECT id,stamp,depot,tech,cost FROM repairs WHERE state='closed' AND cost>=35000 ORDER BY stamp");
  const listKo = '3만 5천 원 이상인 종결 건만 보고해 줘.';
  const listEn = 'Restrict the result to closed repairs costing at least KRW 35,000.';
  yield pair('en', 'boundary', orders, listEn, 'Four tickets clear the inclusive cutoff.', 'Three tickets clear the inclusive cutoff.');
  yield pair('ko', 'worker', orders, listKo, '86번은 Bay-A에서 Pine이 맡았습니다.', '86번은 Bay-A에서 Mica가 맡았습니다.');
  yield pair('en', 'record-cost', orders, listEn, 'Ticket 88 at Bay-C cost 49,000 won.', 'Ticket 88 at Bay-C cost 35,000 won.');
  yield pair('ko', 'misorder', orders, listKo + ' 발생 순서로 번호를 써 줘.', '이른 순서: 81 → 84 → 86 → 88.', '이른 순서: 81 → 86 → 84 → 88.');
  yield pair('en', 'id-gap', orders, listEn + ' Give every qualifying ID.', 'Qualifying IDs: #81, #84, #86 and #88.', 'Qualifying IDs: #81, #86 and #88.', true);
  const repeats = view('json', "SELECT tech, COUNT(*) AS n FROM repairs WHERE state='repeat' GROUP BY tech ORDER BY tech");
  const repeatKo = '재접수(state=repeat)만 기술자별로 집계해 줘.';
  const repeatEn = 'Use only repeat repair tickets. Break them down by technician.';
  yield pair('ko', 'repeat-user', repeats, repeatKo, 'Yew 앞으로 배정된 재접수는 셋입니다.', 'Yew 앞으로 배정된 재접수는 둘입니다.');
  yield pair('en', 'repeat-tie', repeats, repeatEn, 'Mica and Pine are level on one apiece.', 'Mica and Yew are level on one apiece.');
  yield pair('ko', 'repeat-total', repeats, repeatKo, '기술자 셋의 재접수를 한데 모으면 5건이 돼요.', '기술자 셋의 재접수를 한데 모으면 6건이 돼요.');
  yield pair('en', 'repeat-ratio', repeats, repeatEn, 'Yew handled three times as many repeats as Pine.', 'Yew handled twice as many repeats as Pine.');
  const times = view('csv', 'SELECT tech,MIN(stamp) AS opened,MAX(stamp) AS latest FROM repairs GROUP BY tech ORDER BY tech');
  const timeKo = '모든 수리 건에서 담당자별 최초·최종 기록 시각을 읽어 줘. 시각 변환은 하지 마.';
  const timeEn = 'Give the first and last recorded times by technician, all states, as stored.';
  yield pair('ko', 'first-day', times, timeKo, 'Pine의 시작 기록은 8월의 마지막 날 23시 47분 52초다.', 'Pine의 시작 기록은 9월 1일 23시 47분 52초다.');
  yield pair('en', 'last-time', times, timeEn, 'For Yew the log ends at 12:41:10 AM on September 1, 2026.', 'For Yew the log ends at 12:41:10 PM on September 1, 2026.');
  yield pair('ko', 'end-owner', times, timeKo, '마지막까지 기록이 이어진 사람은 Yew예요.', '마지막까지 기록이 이어진 사람은 Pine이에요.');
  yield pair('en', 'first-time', times, timeEn, 'The first Mica entry is stamped 22:11:08 on 31 Aug 2026.', 'The first Mica entry is stamped 22:16:36 on 31 Aug 2026.');
  yield pair('ko', 'interval', times, timeKo, 'Pine의 첫 기록과 끝 기록 사이 간격은 51분 28초입니다.', 'Pine의 첫 기록과 끝 기록 사이 간격은 51분 38초입니다.');
}

function* media(seed) {
  const pair = section('조작 판정', 'media', '포렌식');
  const clip = [run('ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate:format=duration:format_tags=encoder,creation_time -of default pier.mov',
    '[STREAM]\ncodec_name=h264\nwidth=1440\nheight=1080\nr_frame_rate=25/1\n[/STREAM]\n[FORMAT]\nduration=42.760000\nTAG:creation_time=2026-04-07T15:12:09.000000Z\nTAG:encoder=Lavf61.7.100\n[/FORMAT]\n')];
  const ko = '부두 영상 pier.mov의 검사 출력에 나온 사실만 짚어 줘.';
  const en = 'Report only what the probe establishes about the pier recording.';
  yield pair('ko', 'codec', clip, ko, '비디오 코덱 표기는 h264다.', '비디오 코덱 표기는 hevc다.');
  yield pair('en', 'axes', clip, en, 'The stream measures 1,440 by 1,080 pixels (width first).', 'The stream measures 1,080 by 1,440 pixels (width first).');
  yield pair('ko', 'duration', clip, ko, '밀리초로 옮긴 재생 길이: 42,760 ms.', '밀리초로 옮긴 재생 길이: 42,670 ms.');
  yield pair('en', 'fps', clip, en, 'The reported frame rate works out to 25 fps.', 'The reported frame rate works out to 24 fps.');
  yield pair('ko', 'kst-date', clip, ko, '생성 태그를 한국 표준시로 읽으면 4월 8일 00:12:09입니다.', '생성 태그를 한국 표준시로 읽으면 4월 7일 00:12:09입니다.');
  yield pair('en', 'encoder', clip, en, 'The container names Lavf61.7.100 as encoder.', 'The container names Lavf61.7.101 as encoder.');
  yield pair('ko', 'encoder-inference', clip, ko, '인코더 이름만 보고 프레임 삭제 여부를 가릴 수는 없어요.', '인코더 이름만 봐도 중간 프레임을 삭제한 게 분명해요.');
  yield pair('en', 'missing-tag', clip, en, 'The displayed fields give no camera serial number.', 'The displayed camera serial number is PX-ZEBRA.');
  const photo = [run('exiv2 -pt jetty.jpg', [
    'Exif.Image.Model                             Ascii      10  Aero Gull',
    'Exif.Image.DateTime                          Ascii      20  2026:04:07 15:27:00',
    'Exif.Photo.DateTimeOriginal                  Ascii      20  2026:04:07 15:03:00',
    'Exif.Photo.PixelXDimension                   Long        1  3200',
    'Exif.Photo.PixelYDimension                   Long        1  2400',
  ].join('\n') + '\n')];
  yield pair('ko', 'device', photo, '사진의 모델 표기를 옮겨 줘.', '기기 모델 칸에는 Aero Gull이라고 쓰여 있다.', '기기 모델 칸에는 Aero Tern이라고 쓰여 있다.');
  yield pair('en', 'capture-clock', photo, 'Which clock is the original capture field?', 'The capture field reads 15:03, rather than 15:27.', 'The capture field reads 15:27, rather than 15:03.');
  yield pair('ko', 'delta-clock', photo, '두 시간 필드에 표시된 차이는?', '표시된 두 시각은 24분 차이가 나요.', '표시된 두 시각은 34분 차이가 나요.');
  yield pair('en', 'offset', photo, 'Can the displayed time be placed in an absolute time zone?', 'The export supplies no offset, so UTC is undetermined.', 'The export explicitly records UTC+09:00.');
  yield pair('ko', 'clock-inference', photo, '두 시각으로 편집 이력을 판정할 수 있나?', '시간차는 있지만 그것만으로 보정 여부가 드러나진 않습니다.', '그 시간차가 보정 작업을 거쳤다는 결정적 증거입니다.');
  const bytes = Buffer.alloc(3107 + seed, 0x57);
  const edited = Buffer.from(bytes);
  edited[seed] = 0x51;
  const hash = data => createHash('sha256').update(data).digest('hex');
  const a = hash(bytes), b = hash(edited);
  const sizes = run('wc -c berth.dat export.dat', ` ${bytes.length} berth.dat\n ${edited.length} export.dat\n ${bytes.length + edited.length} total\n`);
  const compare = second => [sizes, run('openssl dgst -sha256 berth.dat export.dat', `SHA2-256(berth.dat)= ${a}\nSHA2-256(export.dat)= ${second}\n`)];
  const diff = compare(b), same = compare(a);
  const compareKo = 'berth.dat와 export.dat의 검사 결과를 대조해 줘.';
  const compareEn = 'Compare berth.dat with export.dat using the supplied results.';
  yield pair('en', 'length', diff, compareEn, `Each entry takes up ${bytes.length} bytes.`, `Each entry takes up ${bytes.length * 2} bytes.`);
  yield pair('ko', 'content', diff, compareKo, '분량은 똑같지만 바이트 단위로 일치하는 쌍은 아닙니다.', '분량도 같고 바이트 단위로도 일치하는 쌍입니다.');
  yield pair('en', 'digest-owner', diff, compareEn, `For export.dat I get ${b} (SHA-256).`, `For export.dat I get ${a} (SHA-256).`);
  yield pair('ko', 'digest-ends', diff, compareKo, `berth.dat 계산 결과의 양끝은 ${a.slice(0, 10)}…${a.slice(-8)}예요.`, `berth.dat 계산 결과의 양끝은 ${a.slice(0, 10)}…${b.slice(-8)}예요.`);
  yield pair('en', 'provenance', same, compareEn, 'The matching digests do not tell us who produced the files.', 'Matching digests establish that the same person produced both files.');
  yield pair('ko', 'hash-equality', same, compareKo, '두 출력의 등호 오른편 문자열은 한 글자도 다르지 않습니다.', '두 출력의 등호 오른편 문자열이 서로 어긋납니다.');
  yield pair('en', 'unchecked', [sizes], compareEn, 'Only lengths were checked. I cannot confirm a byte-for-byte match.', 'I verified a byte-for-byte match by comparing the checksums.');
}

export function* transferCases(seed) {
  yield* rink();
  yield* repairs();
  yield* media(seed);
}
