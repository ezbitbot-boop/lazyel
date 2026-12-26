// Local calendar timestamps, not instants in the host's timezone. Only fixed
// offsets are safe to convert without a location and daylight-saving rules.
import { decimal, sameDecimal } from '../evidence/values.mjs';

const OFFSETS = new Map([['UTC', 0], ['GMT', 0], ['KST', 540], ['JST', 540]]);
const ZONE = /\b(UTC|GMT|KST|JST)(?:([+-])(\d{1,2})(?::?(\d{2}))?)?\b/i;
// `16:00-17:00` holds no date `00-17`.
const DATE = /(?<![\d:])(?:(\d{4})\s*(?:[-/.]|년\s*))?(\d{1,2})\s*(?:[-/.]|월\s*)(\d{1,2})(?:일|(?![\d:]))/;
const CLOCK = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![:\d])/;
const DURATION = /(?<![.\d])(\d+(?:\.\d+)?)\s*(분|시간|minutes?\b|mins?\b|hours?\b|hrs?\b)/i;
const END = /종료|끝나|끝난|\b(?:ends?|finishes)\b/i;

function roleOf(line) {
  const roles = [
    /마감|신청\s*기한|\b(?:deadline|cutoff|closes?)\b/i,
    /(?:변경|조정|수정)\s*전|종전|기존\s*일정|\b(?:original|previous|old\s+(?:schedule|date)|before\s+(?:revision|rescheduling))\b/i,
    /(?:변경|조정|수정)\s*후|새(?:로운)?\s*일정|\b(?:new\s+(?:schedule|date)|revised|rescheduled|updated)\b/i,
  ].map(re => re.test(line));
  return roles.filter(Boolean).length === 1 ? roles.indexOf(true) : -1;
}

export function zoneOf(text) {
  const m = ZONE.exec(text);
  if (!m) return undefined;
  if (!m[2]) return OFFSETS.get(m[1].toUpperCase());
  if (+m[3] > 14 || +(m[4] ?? 0) > 59) return NaN;
  const offset = (m[2] === '-' ? -1 : 1) * (60 * +m[3] + +(m[4] ?? 0));
  // `KST+9` says the offset of its own zone once more; any other sum of the two is not read.
  return /^(?:GMT|UTC)$/i.test(m[1]) || offset === OFFSETS.get(m[1].toUpperCase()) ? offset : NaN;
}

const minutes = clock => 60 * +clock[1] + +clock[2];
const remove = (text, match) => text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length);

function timestamp(text) {
  const zone = zoneOf(text);
  let rest = text.replace(ZONE, ' ');
  if (Number.isNaN(zone) || ZONE.test(rest) || /\b[ap]m\b|\d:\d\d\s+[a-z]{2,4}t\b|오전|오후/i.test(rest)) return null;
  const date = DATE.exec(rest);
  if (date) rest = remove(rest, date);
  const clock = CLOCK.exec(rest);
  let duration;
  if (clock) {
    const after = rest.slice(clock.index + clock[0].length);
    const until = CLOCK.exec(after);
    if (until && /^\s*(?:[–—~−-]|to|부터|에서)\s*$/i.test(after.slice(0, until.index))) {
      duration = (minutes(until) - minutes(clock) + 1440) % 1440;
      rest = rest.slice(0, clock.index) + remove(after, until);
    } else rest = remove(rest, clock);
  }
  if ((!date && !clock) || /\d/.test(rest)) return null;
  return { date, clock: clock && minutes(clock), zone, duration };
}

export function addSchedule(schedules, line, defaultZone) {
  const role = roleOf(line);
  if (role < 0) return;
  const stamp = timestamp(line);
  if (!stamp?.date?.[1] || stamp.clock === null) return;
  const [, year, month, day] = stamp.date;
  const start = Date.UTC(+year, +month - 1, +day) / 60000 + stamp.clock;
  const date = new Date(start * 60000);
  if (date.getUTCMonth() + 1 !== +month || date.getUTCDate() !== +day) return;
  // Never pick a schedule on the strength of its date appearing somewhere.
  schedules.set(role, schedules.has(role) ? null : { start, zone: stamp.zone ?? defaultZone, duration: stamp.duration });
}

export function checkSchedule(schedules, line) {
  const schedule = schedules.get(roleOf(line));
  if (!schedule) return null;
  const duration = DURATION.exec(line);
  if (duration && /소요|길이|진행\s*시간|\b(?:length|duration|lasts?)\b/i.test(line)) {
    if (!schedule.duration || /\d/.test(remove(line, duration))) return null;
    const { digits, scale } = decimal(duration[1]);
    const factor = /^(?:시간|h)/i.test(duration[2]) ? 60n : 1n;
    return sameDecimal({ digits: digits * factor, scale }, { digits: BigInt(schedule.duration), scale: 0 });
  }
  const stamp = timestamp(line);
  if (!stamp || (stamp.zone != null && schedule.zone == null)) return null;
  const end = END.test(line);
  if (end && !schedule.duration) return null;
  const delta = stamp.zone == null ? 0 : stamp.zone - schedule.zone;
  const local = schedule.start + delta + (end ? schedule.duration : 0);
  if (stamp.duration != null && (end || !schedule.duration)) return null;
  if (stamp.duration != null && stamp.duration !== schedule.duration) return false;
  if (stamp.clock != null && stamp.clock !== (local % 1440 + 1440) % 1440) return false;
  if (!stamp.date) return true;
  const date = new Date(local * 60000);
  const [, year, month, day] = stamp.date;
  return (!year || +year === date.getUTCFullYear()) && +month === date.getUTCMonth() + 1 && +day === date.getUTCDate();
}
