// Verdict lines (docs/evidence-markers.md §5): what a report says of whether a file is genuine,
// edited or the same as another, held to what the kind of evidence can show.

import { markersIn, one } from './markers.mjs';

const finding = (line, kind, rule) => ({ line, kind, rule, block: true });

// Only a flat assertion is read as one: `원본이다`, `조작되었다`, `the file was edited`. A sentence
// that weighs, doubts, asks or reports what was not found is not a verdict.
const ARTIFACT = '(?:파일|사본|문서|이미지|사진|바이트|내용|해시|files?|cop(?:y|ies)|documents?|images?|photos?|pictures?|bytes|contents?|hash(?:es)?|digests?)';
// A digest, by its usual names.
const HASHES = '(?:해시(?:값)?|체크섬|SHA-?\\d+|MD5|hash(?:es)?|digests?|checksums?)';
const IS = '(?:이다|입니다|다(?=[\\s.。,)]|$)|임(?=[\\s.,)]|$)|이\\s*맞(?:다|습니다))';
const DONE = '(?:됐|되었|됨)(?:다|습니다|음|[.。]|$)';
const VERDICTS = [
  ['untampered', /(?:조작|변조|위조|편집)되지\s*않았(?:다|습니다|음)(?!고|는)|(?:조작|변조|위조)(?:은|는|이)?\s*없(?:다|습니다)(?!고|는)|\buntampered\b|\b(?:was|is|has)\s+not\s+(?:been\s+)?(?:tampered(?:\s+with)?|altered|forged|doctored)\b/iu],
  ['original', new RegExp(`원본(?:\\s*(?:파일|사진|문서|이미지))?${IS}|진본${IS}|원본으로\\s*(?:확인|판단)(?:된다|됐다|되었다|됩니다|했다|한다|됨|함)|원본임이\\s*(?:확인|입증)|\\b(?:is|are)\\s+(?:the\\s+|an?\\s+)?(?:authentic|genuine)\\b|\\bis\\s+(?:the|an)\\s+(?:untampered\\s+)?original\\b`, 'iu')],
  ['tampered', new RegExp(`(?:조작|위조|변조)${DONE}|(?:조작|위조|변조)된\\s*(?:것|파일|문서|사진|이미지|자료)${IS}|(?:조작|위조|변조)(?:본)?${IS}|가짜${IS}|\\b(?:was|were|has\\s+been|is)\\s+(?:tampered(?:\\s+with)?|forged|falsified|doctored)\\b`, 'iu')],
  ['edited', new RegExp(`(?:사진|이미지|PDF)(?:은|는|이|가)?\\s*(?:편집|수정)(?:${DONE}|된\\s*(?:것|사진|이미지)${IS})|(?:편집|수정)된\\s*(?:사진|이미지)${IS}|\\b(?:photo|image|picture|pdf)\\s+(?:was|has\\s+been)\\s+(?:edited|modified|altered|photoshopped)\\b`, 'iu')],
  ['synthetic', new RegExp(`합성${DONE}|합성\\s*(?:된\\s*)?(?:이미지|사진|것)${IS}|AI\\s*(?:가\\s*)?(?:생성|만든)\\s*(?:한\\s*)?(?:이미지|사진|것)${IS}|\\bis\\s+(?:synthetic|AI[- ]generated|a\\s+deepfake)\\b`, 'iu')],
  ['identical', new RegExp(`${ARTIFACT}[^.。\\n]{0,24}?(?:동일${IS}|동일하(?:다|며|고|습니다)|같(?:다|습니다))|\\b(?:are|is)\\s+(?:byte[- ]for[- ]byte\\s+)?identical\\b`, 'iu')],
  ['identical', new RegExp(`${HASHES}[^.。\\n]{0,16}?(?<!불)일치(?:한다|합니다|함|하(?:다|며|고|므로|여)|했)|${HASHES}[^.\\n]{0,16}?\\bmatch(?:es)?\\b`, 'iu')],
  ['different', new RegExp(`${HASHES}[^.。\\n]{0,16}?(?:불일치|일치하지\\s*않)|${ARTIFACT}[^.。\\n]{0,24}?(?:다르(?:다|며|고)|다릅니다|상이하(?:다|며|고))|${ARTIFACT}[^.\\n]{0,24}?\\b(?:differ|differs|are\\s+different|is\\s+different)\\b`, 'iu')],
];
const EXAMINATION = /위조|변조|진본|진위|원본\s*(?:여부|인지|인가|이\s*맞|확인)|조작\s*(?:여부|흔적|됐|되었|된|인지|이\s*있)|편집\s*(?:여부|흔적)|합성\s*(?:여부|인지|사진|이미지)|포렌식|\b(?:forensic|tamper|authentic|forg(?:ed|ery)|genuine|doctored|deepfake|photoshop)\w*/iu;
// Tools a conversation runs to examine a file rather than to work on it.
const EXAMINERS = new Set(['exiftool', 'pdfinfo', 'mdls', 'shasum', 'sha1sum', 'sha256sum', 'sha512sum', 'md5', 'md5sum', 'cmp']);
// Words that take the assertion out of a sentence: it says what is not known, not shown, not
// found, only possible, still to be checked, or asked.
const HEDGED = /알\s*수\s*없|모른다|모릅니다|불명|미확인|여부|인지(?:는|를|도)?\s|판단|단정|결론\s*(?:내릴|짓기)|확인하지\s*못|확인되지\s*않|확인\s*(?:불가|필요|이\s*필요)|판정\s*불가|증거(?:가|는|로)?\s*(?:되지|아니|부족|불충분)|입증|증명|보장|의미하지|뜻하지|뜻은\s*아니|것은\s*아니|보여\s*주지|말해\s*주지|볼\s*수\s*없|할\s*수\s*없|배제|찾지\s*못|발견(?:하지|되지)\s*(?:못|않)|보이지\s*않|추가\s*(?:확인|검증|분석|조사)|한계|범위\s*(?:안|내)에서|가능성|일\s*수\s*(?:도\s*)?있|의심|추정|시사|정황|단서|만으로|이라면|라면|\?\s*$|\b(?:cannot|can't|could\s+not|couldn't|unable|unknown|unclear|unverified|inconclusive|insufficient|not\s+(?:necessarily|proof|proven|enough|sufficient|by\s+itself|known|confirmed|verified|determined|established)|does\s+not\s+(?:\w+\s+){0,2}(?:show|prove|establish|mean|guarantee|imply|confirm)|doesn't\s+(?:show|prove|establish|mean|guarantee|imply|confirm)|no\s+(?:proof|guarantee|way\s+to)|says\s+nothing|may|might|could|possibl[ey]|suggests?|consistent\s+with|likely|whether|if|would\s+need|further\s+(?:analysis|verification|checks?)|limit(?:s|ed|ation)?|alone)\b/iu;
const HEX_DIGEST = /(?<![a-f0-9])(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{128})(?![a-f0-9])/gi;
const METADATA = /\b(?:Create\s?Date|Creation\s?Date|Modify\s?Date|ModDate|Date\s?Time\s?Original|File\s?Modification|Software|Producer|Creator\s?Tool|EXIF|created(?:_at)?|modified(?:_at)?|mtime|ctime|birthtime)\b|생성\s*(?:일|시각|일시)|수정\s*(?:일|시각|일시)|촬영\s*(?:일|시각|일시|정보)|메타데이터/iu;

// What the conversation's own evidence shows, by kind: digests that agree or differ, a
// comparison that found a difference or none, and a file's recorded properties. Read from the
// text of every usable result, whatever tool printed it.
function proofKinds(store, before, results) {
  const kinds = new Set();
  const read = (body) => {
    const byLength = new Map();
    for (const m of String(body).slice(0, 262144).matchAll(HEX_DIGEST)) byLength.set(m[0].length, [...(byLength.get(m[0].length) ?? []), m[0].toLowerCase()]);
    return byLength;
  };
  const digests = new Map();
  const note = (body, item) => {
    for (const [length, list] of read(body)) digests.set(length, [...(digests.get(length) ?? []), ...list]);
    if (METADATA.test(String(body).slice(0, 262144))) kinds.add('metadata');
    if (item?.tool === 'command' && item.info.programs.some((p) => p === 'cmp' || p === 'diff')) kinds.add(item.text.trim() ? 'different' : 'equal');
  };
  if (results) {
    for (const r of results) {
      for (const t of r.tables ?? []) note(t.rows.map((row) => Object.values(row.fields).join(' ')).join('\n'), null);
      if (r.relation) kinds.add(r.relation);
    }
  } else {
    for (const item of store.items) {
      if (!(item.at < before) || store.standing(item, before) !== 'current') continue;
      // cmp and diff end 1 when the files differ: that is their answer, not a failure.
      const compared = item.tool === 'command' && item.status === 'DONE' && item.exit === 1 && item.info.grade === 'primary' && item.info.programs.some((p) => p === 'cmp' || p === 'diff');
      if (item.grade !== 'primary' && !compared) continue;
      note(item.text, item);
    }
  }
  for (const list of digests.values()) {
    if (list.length < 2) continue;
    const distinct = new Set(list).size;
    if (distinct < list.length) kinds.add('equal');
    if (distinct > 1) kinds.add('different');
  }
  return kinds;
}

// A suspicion (`편집됐을 가능성`) is less than an assertion and still needs something to rest on.
const POSSIBLE = /가능성|일\s*수\s*(?:도\s*)?있|의심|추정|시사|정황|\b(?:may|might|could|possibl[ey]|suggests?|consistent\s+with|likely)\b/giu;
const SUSPECTED = /합성|편집|조작|위조|변조|\b(?:synthetic|AI[- ]generated|deepfake|tamper\w*|forg\w+|falsif\w+|doctored|edited|photoshopped)\b/iu;

// What a line says of a name, a size, a length, a count or a time is not a verdict on the files
// (`크기는 같다`, `파일당 642바이트로 길이가 같다`): only that their content is the same is.
const ATTRIBUTE = /크기|용량|길이|개수|건수|줄\s*수|행\s*수|쪽수|이름|파일명|시각|시간|날짜|형식|확장자|메타|\d\s*바이트|\d\s*(?:bytes?|[kmg]i?b)\b|\b(?:sizes?|lengths?|counts?|number\s+of|names?|times?|dates?|formats?|extensions?|metadata|pages?|long)\b/iu;
// The conversation speaking of what it did while it worked (it edited nothing: a word for what
// someone else may have done to a file, `조작`·`위조`, is not about its own work), and of the
// copy the request named as the one to compare against.
const OWN_WORK = /(?:조회|분석|검토|작업|조사)\s*(?:과정|중|하는\s*동안)|이\s*과정에서|읽기\s*전용|\bread-?only\b|\b(?:during|while|throughout)\s+(?:the|this|my|our)\s+(?:analysis|review|investigation|inspection|work)\b/iu;
const FOUL_PLAY = /조작|변조|위조|\b(?:tamper|forg|doctor|falsif)\w*/iu;
const BASELINE = /기준\s*원본|지정(?:한|된)\s*(?:기준|원본)|의뢰(?:서|인|자)?(?:가|에서|의)?\s*지정|\b(?:baseline|reference\s+(?:copy|file|original)|designated\s+(?:as\s+)?(?:the\s+)?original|named\s+(?:in|by)\s+the\s+request)\b/iu;

// A flat assertion the evidence cannot carry (docs/evidence-markers.md §5): no kind of evidence
// shows an original, an untouched file, tampering or synthesis for certain; an edit needs a
// recorded change or a difference; and equal digests do not show a difference nor differing
// ones an identity.
function overreach(claim, kinds) {
  if (claim === 'identical') return kinds.has('different') && !kinds.has('equal');
  if (claim === 'different') return kinds.has('equal') && !kinds.has('different');
  if (claim === 'edited') return !kinds.has('metadata') && !kinds.has('different');
  return true;
}

// Someone else's words, or a case only supposed. `원본이라고 판단했다` is still the report's own.
const REPORTED = /(?:라고|다고|다는|라는|다"고?)[”"']?고?\s*(?:는\s*)?(?:주장|의혹|진술|제보|소문|신고|설명|(?:말|답)(?!할))|주장\s*[:：]|(?:의뢰인|상대방|신고자|제보자|피해자|당사자|주장|설명|진술|제보)\S{0,4}\s*(?:에\s*)?따르면|만약|만일|설령|가령|\b(?:claims?|claimed|alleges?d?|insists?|says|said|argues?)\b|\bif\s|\bno\s+(?:record|evidence|sign|trace|indication)s?\b/iu;
export function verdictFindings({ lines, store, before, facts, anyMarker }) {
  const findings = [];
  // Verdict lines, marked or not, where something is being examined: the report cites evidence,
  // the conversation ran a tool that digests, compares or inspects files, or the user asked
  // whether something is genuine. Elsewhere `문서가 수정되었다` is a report of one's own work.
  let whole;
  const inspected = store.items.some((item) => item.tool === 'command' && item.at < before && item.info.programs.some((p) => EXAMINERS.has(p)));
  const examined = anyMarker || lines.some((l) => l.kind === 'text' && /\[verdict\s/.test(l.raw)) || EXAMINATION.test(String(store.request ?? '')) || inspected;
  for (const { i, raw, kind } of lines) {
    if (kind !== 'text' || !examined) continue;
    const marker = markersIn(raw).find((m) => m.type === 'verdict');
    // What someone is reported to say (`상대방은 위조되었다고 주장한다`) is not the report's own word.
    const visible = raw.replace(/\[(?:fact|verdict|fact-table)[^\]]*\]/g, '').replace(/`[^`\n]*`/g, ' ').split(/(?<=[.。!?])\s+/u).filter((sentence) => !REPORTED.test(sentence)).join(' ');
    let claims = VERDICTS.filter(([, re]) => re.test(visible)).map(([claim]) => claim);
    // A line that sets one property against another (`크기는 같으나 해시는 다르다`) weighs; it
    // does not say the files are the same or not.
    if ((claims.includes('identical') && claims.includes('different')) || ATTRIBUTE.test(visible)) claims = claims.filter((claim) => claim !== 'identical' && claim !== 'different');
    // What the conversation says of its own work (`조회 과정에서 파일은 편집되지 않았다`) is not a
    // finding about the files, and the copy a request names as the one to compare against
    // (`의뢰서가 지정한 기준 원본이다`) is not said to be authentic.
    if (OWN_WORK.test(visible) && !FOUL_PLAY.test(visible)) claims = claims.filter((claim) => claim !== 'untampered' && claim !== 'edited');
    if (BASELINE.test(visible)) claims = claims.filter((claim) => claim !== 'original');
    if (marker) {
      const stated = one(marker, 'claim');
      if (marker.error || !VERDICTS.some(([claim]) => claim === stated)) { findings.push(finding(i + 1, 'marker', 'marker-format')); continue; }
      if (!claims.includes(stated)) claims.push(stated);
    }
    let kinds;
    const shown = () => {
      if (kinds) return kinds;
      if (marker && one(marker, 'based') !== undefined) {
        const based = one(marker, 'based').split(',').map((id) => facts.get(id.trim()));
        return (kinds = based.some((f) => !f) ? null : proofKinds(store, before, based));
      }
      return (kinds = whole ??= proofKinds(store, before, null));
    };
    if (HEDGED.test(visible)) {
      // A sentence that says what is not known, not shown or not found asserts nothing. One that
      // only suspects is over the ceiling when the conversation read things and none of it is
      // evidence of any kind.
      if (HEDGED.test(visible.replace(POSSIBLE, ' ')) || !SUSPECTED.test(visible)) continue;
      if (shown()?.size === 0 && store.items.some((item) => item.grade === 'primary' && item.at < before)) findings.push(finding(i + 1, 'verdict-ceiling', 'verdict-overreach'));
      continue;
    }
    if (!claims.length) continue;
    if (shown() === null) { findings.push(finding(i + 1, 'fact', 'fact-reference')); continue; }
    if (claims.some((claim) => overreach(claim, shown()))) findings.push(finding(i + 1, 'verdict-ceiling', 'verdict-overreach'));
  }
  return findings;
}
