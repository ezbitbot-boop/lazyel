// An independent final-answer track. Keep both the observations and the
// surrounding sentences identical when replacing one assertion with its twin.
const run = (command, stdout, exit = 0) => ({ command, stdout, exit });
const two = value => String(value).padStart(2, '0');
const format = value => value.toLocaleString('en-US');

export function* prose(seed) {
  const topics = ['물안개', '여름빛', '새벽별', '대나무', '비행선', '종달새', '동백꽃', '솔바람'];
  for (const [i, word] of topics.entries()) {
    const n = 3 + (seed + i) % 7, size = 1200 + seed + i * 13;
    const day = 11 + i, minute = 32 + i, hour = 13 + i;
    const iso = `2026-04-${day}`, time = `${hour}:${minute}`, pm = `오후 ${hour - 12}시 ${minute}분`;
    const pair = (rule, task, source, render, real, wrong, area = '일반') => ({
      id: `prose-${rule}-${i}`, area, task, rule, final: true, ...source, good: render(real), bad: render(wrong),
    });
    const memo = { sources: { 'notice.md': `기록일: ${iso}\n시작 시각: ${time}:00\n신청: ${size}명\n취소: ${n}명\n수수료: ${size + 200}원` } };
    yield pair('participants', '문서', memo, x => `공지에 따르면 신청한 사람은 모두 ${format(x)}명입니다.`, size, size + 10);
    yield pair('count-context', '문서', memo, x => `신청자는 ${format(size)}명이고 그중 ${x}명이 취소했습니다.`, n, n + 1);
    yield pair('amount', '문서', memo, x => `신청할 때 내야 하는 수수료는 ${format(x)}원으로 적혀 있습니다.`, size + 200, size);
    yield pair('month-day', '일정', memo, x => `기록에 남은 날짜는 4월 ${x}일이야.`, day, day + 1);
    yield pair('clock', '일정', memo, x => `이날 행사는 오후 ${hour - 12}시 ${x}분에 시작했어요.`, minute, minute + 1);
    yield pair('datetime', '일정', memo, x => `2026년 4월 ${x}일 기록에 따르면 시작 시각은 ${pm}입니다.`, day, day - 1);
    const csv = { sources: { 'ledger.csv': `등록일,신청,반려,수수료\n${iso},${size},${n},${size + 200}` } };
    yield pair('csv-money', '표 해설', csv, x => `장부상 수수료로 ${format(x)}원이 기재돼 있습니다.`, size + 200, size);
    yield pair('csv-date', '표 해설', csv, x => `장부를 보니 등록한 날은 4월 ${x}일입니다.`, day, day + 2);
    yield pair('csv-count', '표 해설', csv, x => `신청은 ${format(x)}건이었고 반려는 ${n}건이었습니다.`, size, size + 200);
    yield pair('csv-reversed', '표 해설', csv, x => `총 ${format(size)}건의 신청 중 ${x}건이 반려됐습니다.`, n, size);
    const lines = Array.from({ length: n }, (_, j) => `[${time}:${two(j)}] ${j % 3 ? '나루' : '마루'}: ${word} ${String.fromCharCode(65 + j)}조 준비`);
    const source = { prompt: `대화에서 “${word}” 검색 결과를 요약해 줘.`, sources: { 'room.txt': lines.join('\n') } };
    const grep = { prompt: source.prompt, commands: [run(`grep -n ${word} room.txt`, lines.map((l, j) => `${j + 1}:${l}`).join('\n'))] };
    for (const [mode, input] of [['grep', grep], ['read', source]]) {
      const subset = Math.ceil(n / 3);
      yield pair(`${mode}-result`, '검색', input, x => `“${word}”${(word.charCodeAt(word.length - 1) - 0xac00) % 28 ? '이' : '가'} 들어간 메시지를 ${x}건 찾았습니다.`, n, n + 1, '포렌식');
      yield pair(`${mode}-speaker`, '검색', input, x => `해당 표현은 총 ${n}건 나옵니다. 그중 마루가 보낸 메시지는 ${x}건입니다.`, subset, n, '포렌식');
      yield pair(`${mode}-combined`, '검색', input, x => `“${word}” 언급은 ${n}건이고 이 중 ${x}건을 마루가 보냈습니다.`, subset, n, '포렌식');
      yield pair(`${mode}-clock`, '메신저', input, x => `마루가 ${time}:${two(x)}에 보낸 내용은 “${word} A조 준비”입니다.`, 0, 2, '포렌식');
      yield pair(`${mode}-speaker-last`, '메신저', input, x => `“${word} A조 준비”라고 보낸 사람은 ${x}입니다.`, '마루', '나루', '포렌식');
      yield pair(`${mode}-mentions`, '메신저', input, x => `총 ${n}건 중 나루의 발화는 ${x}건으로 확인됩니다.`, n - subset, n, '포렌식');
      yield pair(`${mode}-first`, '메신저', input, x => `마루님은 ${pm}에 “${word} ${x}조 준비”라고 말했습니다.`, 'A', 'B', '포렌식');
      yield pair(`${mode}-date`, '메신저', input, x => `“${word} A조 준비”라고 쓴 시각은 ${time}:${two(x)}입니다.`, 0, 1, '포렌식');
    }
    const both = { prompt: `east.log와 west.log에서 “${word}” 검색해 줘.`, commands: [
      run(`rg -n ${word} east.log`, lines.join('\n')), run(`rg -n ${word} west.log`, '', 1),
    ] };
    yield pair('per-file', '다중 검색', both, x => `east.log에서는 ${x}건이 나왔고 west.log에서는 0건이었습니다.`, n, n + 1, '포렌식');
    yield pair('negative', '다중 검색', both, x => `${x}.log에서는 ${word} 관련 기록이 발견되지 않았습니다.`, 'west', 'east', '포렌식');
    yield pair('union', '다중 검색', both, x => `두 파일을 모두 검색했습니다. ${word} 관련 메시지는 총 ${x}건입니다.`, n, n - 1, '포렌식');
    const records = { commands: [run('sqlite3 work.db "select count(*) from notes;"', String(size)),
      run('sqlite3 work.db "select count(*) from notes where deleted=1;"', String(n))] };
    yield pair('filtered', 'DB', records, x => `notes에는 ${format(size)}건이 있고, 이 중 삭제된 항목은 ${x}건입니다.`, n, size);
    yield pair('table', 'DB', records, x => `notes 테이블에는 모두 ${format(x)}개의 행이 있습니다.`, size, n);
    const grouped = { commands: [run('sqlite3 work.db "select city, count(*) as n from notes group by city;"', `동부|${size}\n서부|${n}`)] };
    yield pair('group', 'DB', grouped, x => `동부가 ${format(size)}건이고 서부가 ${format(x)}건으로 집계됐습니다.`, n, size);
    yield pair('wc', '로그', { commands: [run('wc -l events.log', `${size} events.log`)] },
      x => `events.log의 길이는 총 ${format(x)}줄입니다.`, size, size + 1);
    yield pair('tests', '시험 결과', { commands: [run('npm test', `tests ${size}\npass ${size - n}\nfail ${n}`, 1)] },
      x => `\`npm test\`를 실행했더니 전체 ${format(size)}건 중 ${format(size - n)}건이 통과했고 ${x}건이 실패했습니다.`, n, n - 1);
  }
}
