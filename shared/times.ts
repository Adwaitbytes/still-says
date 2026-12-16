import { formatTime, fromMinutes, toMinutes, zoneOffset } from "./clock";
import { isMoveNotice } from "./context";

type Meridiem = "a" | "p" | null;

export type TimeMention = {
  start: number;
  end: number;
  hour: number;
  minute: number;
  meridiem: Meridiem;
  /** No am/pm and no 24-hour clue: "6:30" may mean morning or evening. */
  ambiguous: boolean;
  /** Minutes east of UTC when the page names a zone we know. */
  offset: number | null;
  raw: string;
  /** The half of the day comes from a nearby word or the other end of a range. */
  inherited: boolean;
  /** When a range ends, in minutes after midnight. */
  until: number | null;
  /** Written in words, so a correction has no digits to copy the style of. */
  spelled: boolean;
};

const ZONES: Record<string, number> = {
  UTC: 0, GMT: 0, EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360,
  PST: -480, PDT: -420, AEST: 600, AEDT: 660, AWST: 480, NZST: 720, NZDT: 780, HKT: 480, GST: 240,
  EET: 120, EEST: 180, WET: 0, WEST: 60, SAST: 120, EAT: 180, PKT: 300, CET: 60, CEST: 120, BST: 60, SGT: 480, JST: 540, IST: 330,
};
// IST also means Israel and Irish time, so trust it only for events in India.
const AREAS: Record<string, string> = { ET: "America/New_York", CT: "America/Chicago", MT: "America/Denver", PT: "America/Los_Angeles" };
const INDIA = new Set(["Asia/Kolkata", "Asia/Calcutta", "Asia/Colombo"]);

const mer = (name: string) => String.raw`(?:\s?(?<${name}>[ap])\.?\s?m\b\.?)`;
const TIME = new RegExp(
  String.raw`(?<![\w:.,/$₹€£])(?:`
    + String.raw`(?<hour>\d{1,2})(?<sep>[:.])(?<minute>[0-5]\d)(?::[0-5]\d)?${mer("half")}?`
    + String.raw`|(?<bare>\d{1,2})${mer("bareHalf")}`
    + String.raw`|(?<packed>\d{1,2})(?<packedMinute>[0-5]\d)${mer("packedHalf")}`
    + String.raw`|(?<french>[01]\d|2[0-3])h(?<frenchMinute>[0-5]\d)\b`
    + String.raw`|(?<military>[01]\d|2[0-3])(?<militaryMinute>[0-5]\d)(?=(?:\s?(?:-|–|to)\s?\d{4})?\s?h(?:ou)?rs?\b)`
    + String.raw`|(?<word>noon|midnight)\b)(?![\d:/%])`,
  "gi",
);
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NUMBER = String.raw`(?:${NUMBERS.join("|")})`;
const SPELLED = new RegExp(
  String.raw`\b(?:(?<part>half|quarter)[ -](?<side>past|to)[ -](?<of>${NUMBER}|\d{1,2})`
    + String.raw`|(?<clock>${NUMBER}|\d{1,2})\s?o['’]?clock`
    + String.raw`|(?<said>${NUMBER})[ -](?<saidMinute>thirty|fifteen|forty[ -]five)(?![ -]?min)`
    + String.raw`|(?<alone>${NUMBER})(?=\s?[ap]\.?\s?m\b))\b${mer("half")}?`,
  "gi",
);
const ZONE = /^\s?\(?(?:(UTC|GMT)\s?([+-]\d{1,2})(?::?(\d\d))?|([A-Z]{3,4}|[ECMP]T)\b)/;
const RANGE = /^\s*(?:-|–|—|to|till|until)\s*$/i;
const ENDING = /(?:\b(?:until|till|ends?(?:\s+(?:at|by))?|closes?(?:\s+at)?|wraps?(?:\s+up)?(?:\s+(?:at|by))?)|[:.]\d\d\s*[–—])\s*$/i;
const HOURS = /^\s?(?:h(?:ou)?rs?|uhr)\b/i;
// "6.30" is a price or a version unless the words before it say it is a time.
const TIME_CUE = /\b(?:doors?|at|from|starts?|starting|begins?|opens?|kick-?off|time)(?:\s+(?:at|from|open))?\s*:?\s*$/i;
const MONEY_OR_VERSION = /\b(?:tickets?|price[sd]?|entry|version|rs|inr|usd|eur|gbp)\b[^.;]{0,20}$/i;
const CURRENCY = /^\s?(?:€|£|\$|₹|eur|usd|gbp|inr|euros?|per\b)/i;

const blankLinks = (line: string) => line.replace(/https?:\/\/\S+/gi, (url) => " ".repeat(url.length));
const numberOf = (word: string) => (/^\d/.test(word) ? Number(word) : NUMBERS.indexOf(word.toLowerCase()) + 1);
const halfOf = (letter: string | undefined) => (letter?.toLowerCase() ?? null) as Meridiem;
const onClock = (hour: number, half: Meridiem) => (half ? (hour % 12) + (half === "p" ? 12 : 0) : hour);

/** `clock24`: the page writes evening hours as 13 to 23, so a bare "9:00" is the morning. */
type Reading = { tz: string; date: string; clock24?: boolean };

const EVENING_24 = /(?<![\w:.,/])(?:1[3-9]|2[0-3]):[0-5]\d\b(?!\s?[ap]\.?\s?m)/i;
const TWELVE = /\d\s?[ap]\.?\s?m\b/i;
export const usesClock24 = (text: string) => EVENING_24.test(text) && !TWELVE.test(text);

/** Start times named in a line. The end of a range is not a claim about when to arrive. */
export function findTimes(line: string, { tz, date, clock24 = false }: Reading): TimeMention[] {
  const text = blankLinks(line);
  const found = [...digitTimes(text, tz, date, clock24), ...spelledTimes(text)].sort((a, b) => a.start - b.start);
  return splitRanges(text, found).map((t) => settleHalf(text, t));
}

function digitTimes(text: string, tz: string, date: string, clock24: boolean): TimeMention[] {
  const found: TimeMention[] = [];
  for (const m of text.matchAll(TIME)) {
    const g = m.groups!;
    const word = g.word?.toLowerCase();
    const meridiem = halfOf(g.half ?? g.bareHalf ?? g.packedHalf);
    const hours24 = g.french !== undefined || g.military !== undefined;
    const written = Number(g.hour ?? g.bare ?? g.packed ?? g.french ?? g.military ?? (word === "noon" ? 12 : 0));
    const minute = Number(g.minute ?? g.packedMinute ?? g.frenchMinute ?? g.militaryMinute ?? 0);
    const start = m.index;
    let end = start + m[0].trimEnd().length;
    if (meridiem && (written < 1 || written > 12)) continue;
    if (written > 23) continue;
    const after = text.slice(end, end + 20);
    const saysHours = HOURS.test(after);
    if (g.sep === "." && !meridiem && !saysHours) {
      const before = text.slice(Math.max(0, start - 40), start);
      if (!TIME_CUE.test(before) || MONEY_OR_VERSION.test(before) || CURRENCY.test(after)) continue;
    }
    let offset: number | null = null;
    const zone = ZONE.exec(after);
    if (zone) {
      const name = zone[1] ?? zone[4];
      if (zone[2] !== undefined) {
        const h = Number(zone[2]);
        offset = h * 60 + Math.sign(h || 1) * Number(zone[3] ?? 0);
      } else if (name in ZONES && (name !== "IST" || INDIA.has(tz))) offset = ZONES[name];
      else if (name in AREAS) offset = zoneOffset(AREAS[name], date);
      if (offset !== null) end += zone[0].length;
    }
    const padded = g.hour?.startsWith("0") ?? false;
    found.push({
      start, end, hour: onClock(written, meridiem), minute, meridiem, offset,
      ambiguous: !meridiem && !clock24 && !hours24 && !saysHours && word === undefined && offset === null && !padded && written >= 1 && written <= 12,
      raw: text.slice(start, end), inherited: false, until: null, spelled: word !== undefined,
    });
  }
  return found;
}

/** "half past six", "six thirty pm", "7 o'clock". */
function spelledTimes(text: string): TimeMention[] {
  const found: TimeMention[] = [];
  for (const m of text.matchAll(SPELLED)) {
    const g = m.groups!;
    const named = numberOf(g.of ?? g.clock ?? g.said ?? g.alone);
    if (named < 1 || named > 12) continue;
    const toNext = g.side?.toLowerCase() === "to";
    const part = g.part?.toLowerCase() === "quarter" ? 15 : 30;
    const said = g.saidMinute?.toLowerCase();
    const minute = g.part ? (toNext ? 60 - part : part) : said === undefined ? 0 : said === "thirty" ? 30 : said === "fifteen" ? 15 : 45;
    const meridiem = halfOf(g.half);
    const raw = m[0].trimEnd();
    found.push({
      start: m.index, end: m.index + raw.length, minute, meridiem, raw,
      hour: onClock(toNext ? ((named + 10) % 12) + 1 : named, meridiem),
      ambiguous: !meridiem, offset: null, inherited: false, until: null, spelled: true,
    });
  }
  return found;
}

const PART_OF_DAY = String.raw`\b(?<part>morning|afternoon|evening|night|tonight)\b`;
const PART_AFTER = new RegExp(String.raw`^[^.;,!?\d]{0,24}${PART_OF_DAY}`, "i");
const PART_BEFORE = new RegExp(String.raw`${PART_OF_DAY}[^.;!?\d]{0,16}$`, "i");

/** "7:30 tomorrow morning" is not an evening time, even with no am or pm. */
function settleHalf(text: string, t: TimeMention): TimeMention {
  if (!t.ambiguous) return t;
  const near = PART_AFTER.exec(text.slice(t.end, t.end + 40)) ?? PART_BEFORE.exec(text.slice(Math.max(0, t.start - 30), t.start));
  if (!near) return t;
  const half = near.groups!.part.toLowerCase() === "morning" ? "a" : "p";
  return { ...t, hour: onClock(t.hour, half), ambiguous: false, inherited: true };
}

function splitRanges(text: string, found: TimeMention[]): TimeMention[] {
  const starts: TimeMention[] = [];
  let previousEnd: TimeMention | null = null;
  for (const t of found) {
    const gap = previousEnd ? text.slice(previousEnd.end, t.start) : null;
    if (previousEnd && gap !== null && RANGE.test(gap) && !isMoveNotice(text.slice(0, previousEnd.start))) {
      const start = starts.at(-1);
      if (start && start.end === previousEnd.end && t.meridiem && start.ambiguous) inherit(start, t);
      if (start && start.end === previousEnd.end) {
        if (start.ambiguous && !t.meridiem && t.hour > 12) start.ambiguous = false;
        if (!t.ambiguous && !start.ambiguous) start.until = t.hour * 60 + t.minute;
      }
      if (start && start.offset === null) start.offset = t.offset;
      previousEnd = t;
      continue;
    }
    previousEnd = t;
    const bare = /(?<![\w:.,/-])(\d{1,2})\s*(?:-|–|—|to)\s*$/i.exec(text.slice(0, t.start));
    if (bare && t.meridiem && Number(bare[1]) >= 1 && Number(bare[1]) <= 12) {
      const start: TimeMention = {
        start: bare.index, end: bare.index + bare[1].length, hour: Number(bare[1]), minute: 0,
        meridiem: null, ambiguous: true, offset: t.offset, raw: bare[1], inherited: true, until: t.hour * 60 + t.minute, spelled: false,
      };
      inherit(start, t);
      starts.push(start);
      continue;
    }
    if (ENDING.test(text.slice(0, t.start))) continue;
    starts.push(t);
  }
  return starts;
}

/** "6:30 – 9 PM" starts at 6:30 PM, but "11 – 1 PM" starts in the morning. */
function inherit(start: TimeMention, end: TimeMention) {
  const pm = (start.hour % 12) + 12;
  const am = start.hour % 12;
  const endMinutes = end.hour * 60 + end.minute;
  const sameHalf = end.meridiem === "p" ? pm : am;
  const otherHalf = end.meridiem === "p" ? am : pm;
  start.hour = sameHalf * 60 + start.minute < endMinutes ? sameHalf : otherHalf;
  start.ambiguous = false;
  start.inherited = true;
}

export function saysTime(t: TimeMention, time: string, date: string, tz: string): boolean {
  const stated = t.hour * 60 + t.minute;
  const target = toMinutes(time);
  if (t.offset !== null) {
    const local = stated - t.offset + zoneOffset(tz, date);
    return ((local % 1440) + 1440) % 1440 === target;
  }
  return stated === target || (t.ambiguous && (stated + 720) % 1440 === target);
}

/** Writes the new time the way this page wrote `was`, or null when the rest of the line would stop making sense. */
export function rewriteTime(t: TimeMention, was: string, time: string, date: string, tz: string): string | null {
  const shift = t.offset === null ? 0 : t.offset - zoneOffset(tz, date);
  const local = fromMinutes(toMinutes(time) + shift);
  if (t.until !== null && t.hour * 60 + t.minute < t.until && toMinutes(local) >= t.until) return null;
  const hour = Number(local.slice(0, 2));
  const minute = local.slice(3, 5);
  if (t.spelled) return formatTime(local);
  if (/^\d{3,4}\s?[ap]/i.test(t.raw)) {
    const half = hour < 12 ? "a" : "p";
    return `${hour % 12 || 12}${minute}` + t.raw.replace(/^\d+/, "").replace(/[ap]/i, (c) => (c === c.toUpperCase() ? half.toUpperCase() : half));
  }
  if (/^\d\dh\d\d/i.test(t.raw)) return local.replace(":", "h");
  if (/^\d{4}/.test(t.raw)) return t.raw.replace(/^\d{4}/, local.replace(":", ""));
  const style = /^(\d{1,2})(?:([:.])(\d\d)(?::\d\d)?)?/.exec(t.raw)!;
  const rest = t.raw.slice(style[0].length);
  const bareHour = style[2] === undefined;
  const twelve = t.meridiem !== null || t.ambiguous || t.inherited || (bareHour && !t.raw.startsWith("0"));
  const wasPm = t.ambiguous ? toMinutes(was) >= 720 : t.hour >= 12;
  let h = twelve ? String(hour % 12 || 12) : String(hour);
  if (style[1].startsWith("0")) h = h.padStart(2, "0");
  if (!twelve && style[1].length === 2) h = h.padStart(2, "0");
  const minutes = bareHour && minute === "00" ? "" : `${style[2] ?? ":"}${minute}`;
  if (t.meridiem) {
    const now = hour < 12 ? "a" : "p";
    return h + minutes + rest.replace(/[ap](?=\.?\s?m)/i, (c) => (c === c.toUpperCase() ? now.toUpperCase() : now));
  }
  // The half of the day was implied. Spell it out if it no longer follows.
  const implied = (t.inherited || t.ambiguous) && wasPm !== hour >= 12;
  return h + minutes + (implied ? ` ${hour < 12 ? "AM" : "PM"}` : "") + rest;
}
