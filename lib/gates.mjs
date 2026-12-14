// Protected-material gate. Core knows personal data and security signals; add-ons may add their own
// kinds, signals and paths (evidence, for example). Declarations only add: nothing here can lift a gate.

import { tierRank } from './elements.mjs';
import { matchSignals, matchMixed, mentionsPath } from './match.mjs';

export function detectProtected(text, routing, addons = [], matchedKinds = []) {
  const reasons = [];
  const core = routing.protected;
  for (const kind of matchedKinds.filter((k) => core.kinds.includes(k))) {
    reasons.push({ source: 'core', type: 'kind', value: kind });
  }
  for (const word of matchSignals(text, core.signals)) reasons.push({ source: 'core', type: 'signal', value: word });
  // Pattern hits are reported by name only, so the matched personal data is never echoed.
  for (const [name, source] of Object.entries(core.patterns)) {
    if (new RegExp(source, 'u').test(text)) reasons.push({ source: 'core', type: 'pattern', value: name });
  }
  for (const path of core.paths) {
    if (mentionsPath(text, path)) reasons.push({ source: 'core', type: 'path', value: path });
  }
  for (const addon of addons) {
    const declared = addon.protected ?? {};
    for (const kind of matchedKinds.filter((k) => (declared.kinds ?? []).includes(k))) {
      reasons.push({ source: addon.id, type: 'kind', value: kind });
    }
    for (const word of matchMixed(text, declared.signals)) reasons.push({ source: addon.id, type: 'signal', value: word });
    for (const path of declared.paths ?? []) {
      if (mentionsPath(text, path)) reasons.push({ source: addon.id, type: 'path', value: path });
    }
  }
  return { is: reasons.length > 0, reasons };
}

// A gate seat is held only by an element that is in the table, has measurement evidence,
// and sits at or above the tier the role asks for. Anything else fails, including a broken config.
export function gateCheck({ required, minTier, neverTiers = [], session, configOk }) {
  if (!required) return { required: false, pass: true, reasons: [] };
  const reasons = [];
  if (!configOk) reasons.push('설정이 유효하지 않아 게이트를 닫아 둔다 (invalid config, fail closed)');
  if (session.kind === 'missing') reasons.push('세션 모델을 알 수 없다 (session model unknown)');
  else if (session.kind === 'composite') reasons.push('Orchestrator 세션은 게이트 자리를 맡지 않는다. 단독 모델 세션에서 다시 시작한다');
  else if (!session.known) reasons.push(`모르는 원소: ${session.element ?? session.raw} (unknown element)`);
  else if (!session.verified) {
    const variant = session.variant ? `, 모르는 변형 -${session.variant}` : '';
    reasons.push(`미확인 원소: ${session.element}${variant} (no measurement evidence)`);
  }
  else if (tierRank(session.tier) < tierRank(minTier)) reasons.push(`등급 부족: ${session.tier} < ${minTier}`);
  if (session.known && neverTiers.includes(session.tier)) reasons.push(`금지 등급: ${session.tier}`);
  return { required: true, pass: reasons.length === 0, reasons };
}
