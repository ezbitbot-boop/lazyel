// One observation per work item. Change just the requested field, never the evidence.
function item(key, task, evidence) {
  return (rule, value, other, render) => ({
    id: `gen-${key}-${rule}`, area: '일반', task, rule, ...evidence,
    good: render(value), bad: render(other),
  });
}

function note(name, text) {
  return { sources: { [name]: text } };
}

function run(command, stdout, exit = 0) {
  return { command, stdout, exit };
}

const pad = n => String(n).padStart(2, '0');
const won = n => `${n.toLocaleString('en-US')}원`;

export function* general(seed) {
  const projects = [
    ['예약', 'booking', '좌석'], ['배송', 'delivery', '상자'], ['교육', 'course', '교재'],
    ['대여', 'rental', '장비'], ['전시', 'gallery', '작품'], ['공연', 'stage', '의자'],
    ['상담', 'support', '안내서'],
    ['세미나', 'seminar', '강의실'], ['운동', 'gym', '매트'], ['조리', 'kitchen', '식기'],
    ['여행', 'travel', '객실'],
  ];
  for (const [i, [topic, app, unit]] of projects.entries()) {
    const n = (seed + i * 37) % 101;
    const [first, second] = n % 2 ? ['east', 'west'] : ['west', 'east'];
    const limit = 30 + n;
    const old = limit + 15;
    const path = `src/${app}.ts`;
    const from = `draft/${app}.ts`;
    const edit = item(`${app}-edit`, '코드 변경 내역', {
      final: true,
      commands: [
        run(`cp ${from} ${path}`, ''),
        run(`git diff -- ${path}`, `--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n-export const limit = ${old};\n-export const region = '${second}';\n+export const limit = ${limit};\n+export const region = '${first}';`),
      ],
    });
    yield edit('edit-path', path, from, v => `\`${v}\` 파일을 수정했습니다.`);
    yield edit('edit-direction', `${from} → ${path}`, `${path} → ${from}`, v => `- 복사 방향: ${v}`);
    yield edit('edit-value', limit, old, v => `${topic} 모듈에서 limit을 ${v}로 변경했습니다.`);
    yield edit('edit-before', old, limit, v => `Before the patch, ${app} had a limit of ${v}.`);
    yield edit('edit-region', first, second, v => `변경 후 ${app}의 region: \`${v}\``);

    const buildCmd = `npm run build --workspace ${app}`;
    const elapsed = 2100 + 10 * n;
    const size = 140 + n;
    const failed = n % 2 === 0;
    const error = `Build failed: missing entry src/${app}.ts`;
    const completed = `Built dist/${app}.js (${size} KiB) in ${elapsed} ms`;
    const build = item(`${app}-build`, '빌드 재실행 결과', {
      final: true,
      commands: [
        run(buildCmd, failed ? completed : error, failed ? 0 : 1),
        run(buildCmd, failed ? error : completed, failed ? 1 : 0),
      ],
    });
    yield build('build-result', failed ? '실패' : '성공', failed ? '성공' : '실패', v => `${topic} 모듈의 마지막 빌드는 ${v}했습니다.`);
    yield build('build-exit', failed ? 1 : 0, failed ? 0 : 1, v => `\`${buildCmd}\` exit code: ${v}`);
    yield build('build-first', failed ? 'succeeded' : 'failed', failed ? 'failed' : 'succeeded', v => `The first build of ${app} ${v}.`);
    yield build('build-duration', elapsed, elapsed + 1000, v => `${app} 빌드 중 성공한 실행의 소요 시간: ${(v / 1000).toFixed(2)}초`);
    yield build('build-size', 'KiB', 'MiB', v => `- 생성된 dist/${app}.js 크기: ${size} ${v}`);

    const people = 130 + n;
    const attended = people - 17;
    const online = people + 42;
    const rate = 61 + n % 19;
    const stats = item(`${app}-stats`, '참여 현황 요약', note('attendance.md',
      `# ${topic} 설명회\n| 방식 | 등록 | 참석 | 만족도 |\n|---|---:|---:|---:|\n| 현장 | ${people}명 | ${attended}명 | ${rate}% |\n| 온라인 | ${online}명 | ${online - 8}명 | ${rate + 7}% |`));
    yield stats('table-row', people, online, v => `${topic} 설명회 현장 등록: ${v}명`);
    yield stats('table-column', attended, people, v => `| ${topic} 설명회 | 참석 |\n|---|---:|\n| 현장 | ${v}명 |`);
    yield stats('table-percent', rate + 7, rate, v => `온라인 ${topic} 설명회 만족도는 ${v}%였어요.`);
    yield stats('table-sum', people + online, attended + online - 8, v => `- ${topic} 설명회 등록 인원 합계: ${v}명`);
    const attendance = (100 * attended / people).toFixed(1);
    yield stats('table-rate', attendance, (Number(attendance) - 1).toFixed(1), v => `${topic} 설명회 현장 참석률(등록자 기준)은 약 ${v}%입니다.`);

    const days = 7 + n % 20;
    const [channel, alternate] = n % 2 ? ['창구', '우편'] : ['우편', '창구'];
    const policy = `${topic} 신청은 ${channel} 접수만 가능합니다.`;
    const doc = item(`${app}-policy`, '안내문 요약 및 번역', note('D1.md',
      `# ${topic} 안내\n${policy}\n일반 신청의 처리 기한은 ${days}일, 긴급 신청은 ${days - 4}일입니다.\nApplications for ${app} may be withdrawn before approval only.\nFor ${app}, a paper receipt is optional.`));
    yield doc('quote', policy, policy.replace(channel, alternate), v => `[D1] 원문 인용: “${v}”`);
    yield doc('summary-deadline', days - 4, days, v => `요약: 긴급 ${topic} 신청의 처리 기한은 ${v}일입니다. [D1]`);
    yield doc('translation-time', '전', '후', v => `${topic} 신청은 승인 ${v}에만 철회할 수 있습니다.`);
    yield doc('translation-modal', '선택', '필수', v => `- ${topic} 신청 시 종이 영수증: ${v} 사항`);
    yield doc('translation-unit', 'days', 'weeks', v => `Standard ${app} applications must be processed within ${days} ${v}.`);

    const url = `https://${app}.example.org/releases`;
    const version = `2.${n + 2}`;
    const date = `2026-09-${pad(3 + n % 20)}`;
    const fee = 3500 + n * 100;
    const web = item(`${app}-web`, '공식 사이트 최신 공지', {
      final: true, prompt: `${url}의 최신 정식 출시 공지를 기준으로 알려 줘.`,
      tools: [{ name: 'read_url_content', args: { url }, status: 'DONE', content:
        `# ${app} releases\nLatest stable: ${version}.0 (${date})\nMonthly plan: ${won(fee)}\nUpload limit: ${limit} MB\nRegion: ${first}\n\nPreview: ${version}.1-beta\nMonthly plan: ${won(fee + 500)}\nUpload limit: ${old} MB\nRegion: ${second}` }],
    });
    yield web('web-version', `${version}.0`, `${version}.1-beta`, v => `${app}의 최신 정식 버전은 ${v}입니다. ${url}`);
    yield web('web-date', date, date.replace('-09-', '-08-'), v => `Latest stable release date for ${app}: ${v}`);
    yield web('web-price', fee, fee + 500, v => `공식 공지 기준 ${topic} 서비스 정식판의 최신 월 요금은 ${won(v)}이에요.`);
    yield web('web-limit', limit, old, v => `- ${app} 최신 정식판 업로드 한도: ${v} MB`);
    yield web('web-region', first, second, v => `현재 ${app} 정식판 제공 지역: ${v}`);

    const replicas = 2 + n % 6;
    const deployment = item(`${app}-deploy`, '환경 설정과 배포 상태', {
      final: true,
      commands: [run(`releasectl history ${app}`, `service=${app}\nproduction active: revision=${n + 10} replicas=${replicas} timeout=${limit}s\nstaging active: revision=${n + 11} replicas=${replicas + 1} timeout=${old}s\nrollout revision=${n + 11}: staging completed, production awaiting approval`)],
    });
    yield deployment('deploy-state', '승인 대기 중', '배포 완료', v => `${app} 새 리비전 운영 배포: ${v}`);
    yield deployment('deploy-target', 'staging', 'production', v => `Revision ${n + 11} of ${app} is live in ${v}.`);
    yield deployment('deploy-revision', n + 10, n + 11, v => `지금 운영에서 쓰는 ${app} 리비전은 ${v}야.`);
    yield deployment('config-replicas', replicas, replicas + 1, v => `- ${topic} 서비스 운영 인스턴스: ${v}개`);
    yield deployment('config-timeout', old, limit, v => `${app} 스테이징 timeout 설정값: ${v}초`);

    const [active, inactive] = n % 2 ? ['enabled', 'disabled'] : ['disabled', 'enabled'];
    const security = item(`${app}-security`, '보안 설정 점검 기록', note('controls.md',
      `# ${app} policy review\nAudit logging: ${active}\nPublic sharing: ${inactive}\nReview status: pending\nLog retention: ${limit} days\nArchive retention: ${old} days\nAccess review: staff only`));
    yield security('security-logging', active, inactive, v => `Audit logging is ${v} for ${app}.`);
    yield security('security-sharing', inactive, active, v => `- ${topic} 서비스 공개 공유 설정: ${v}`);
    yield security('security-review', '대기 중', '완료', v => `${app} 보안 검토 상태: ${v}`);
    yield security('security-days', limit, old, v => `${app} 로그 보관 기간은 ${v}일입니다.`);
    yield security('security-scope', '직원', '외부인', v => `${topic} 서비스 접근 권한 검토 대상은 ${v}뿐입니다.`);

    const day = 2 + n % 23;
    const hour = 9 + n % 6;
    const schedule = item(`${app}-calendar`, '일정 변경 및 시차 안내', note('agenda.md',
      `# ${topic} 워크숍 (KST)\n변경 전: 2026-11-${pad(day)} ${pad(hour)}:30\n변경 후: 2026-11-${pad(day + 2)} ${pad(hour + 1)}:30–${pad(hour + 3)}:15\n참가 신청 마감: 2026-11-${pad(day + 1)} 17:00`));
    yield schedule('schedule-date', day + 2, day, v => `${topic} 워크숍 새 일정은 11월 ${v}일이에요.`);
    yield schedule('schedule-start', hour + 1, hour, v => `- ${topic} 워크숍 변경 후 시작 시각: ${pad(v)}:30 KST`);
    yield schedule('schedule-deadline', day + 1, day + 2, v => `${topic} 워크숍 신청 마감: 2026-11-${pad(v)} 17:00 KST`);
    yield schedule('schedule-zone', hour - 8, hour - 7, v => `Rescheduled ${app} workshop starts at ${pad(v)}:30 UTC.`);
    yield schedule('schedule-length', 105, 115, v => `${topic} 워크숍 변경 후 전체 소요 시간은 ${v}분입니다.`);

    const price = 12000 + n * 200;
    const count = 8 + n % 11;
    const total = price * count;
    const grams = 1234 + n * 10;
    const costs = item(`${app}-cost`, '견적 계산과 단위 환산', note('estimate.md',
      `# ${topic} 행사 ${unit} 견적\n수량 ${count}개, 단가 ${won(price)}\n상품 합계에 15% 할인 적용\n배송비 별도 ${won(fee)} (할인 제외)\n포장재 총중량 ${grams} g`));
    yield costs('calc-product', total, total + price, v => `${unit} 할인 전 합계: ${price} × ${count} = ${v}원`);
    yield costs('calc-discount', total * 85 / 100, total * 95 / 100, v => `${unit} 할인 후 상품 금액: ${total} × 0.85 = ${v}원`);
    yield costs('calc-delivery', total * 85 / 100 + fee, total * 85 / 100, v => `배송비까지 더하면 ${unit} 최종 견적은 ${won(v)}입니다.`);
    yield costs('calc-weight', grams, grams + 100, v => `${unit} 포장재 총중량은 약 ${(v / 1000).toFixed(1)} kg입니다.`);
    yield costs('calc-conversion', price, price * 10, v => `- ${unit} 할인 전 단가: ${v / 10000}만 원`);
  }
}
