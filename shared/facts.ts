import { addDays, parseDate, toMinutes, weekdayOf, zoneOffset } from "./clock";
import {
  findCalledOff, findOtherVenue, governingDate, isAboutThePage, isAfterwards, isDayClaim, isForCrew, isRetracted, isStartClaim, isThisDay, isUnsettled,
} from "./context";
import { findDates, findWeekdays, rewriteDate, saysDate, type DateMention } from "./dates";
import { hasAddressAfter, placeFinder, samePlace } from "./places";
import { clip, keyOf, toLines } from "./text";
import { findTimes, rewriteTime, saysTime, usesClock24 } from "./times";

export { toLines } from "./text";

export type Facts = { date: string; time: string; place: string };
export const KINDS = ["date", "time", "place"] as const;
export type Kind = (typeof KINDS)[number];

/**
 * current: says what is true now. stale: says something that used to be true.
 * both: contradicts itself. other: says something we cannot match, so a person has to look. silent: does not say.
 */
export type Verdict = "current" | "stale" | "both" | "other" | "silent";
/** `ignored` means a person ruled out what the page says. It is never counted as right. */
export type PageVerdict = Verdict | "ignored";
/**
 * claim: promises a different start or day, so it contradicts a right one nearby.
 * calledOff: says the event is off or unsettled. other: some value we cannot tie to this event.
 */
export type HitStatus = "current" | "old" | "weekday" | "claim" | "calledOff" | "other";

export type Hit = {
  status: HitStatus;
  line: string;
  start: number;
  end: number;
  /** The corrected words in this page's own format, when they can be written safely. */
  replacement: string | null;
  /** Identifies this sentence for this fact, so a person can rule it out. */
  key: string;
};
export type Finding = { verdict: Verdict; hits: Hit[] };
export type PageCheck = Record<Kind, Finding> & {
  /** How many sentences a person ruled out that would have changed the answer. */
  ignored: number;
};

type Options = { tz: string; dismissed?: string[] };
type Mention = { start: number; end: number; status: HitStatus; replacement: string | null };

/**
 * Compares a page with every version of the facts. The last entry in `history` is what is true now.
 * Whenever the words around a mention leave doubt, it counts as "other", never as right.
 */
export function checkPage(text: string, history: Facts[], { tz, dismissed = [] }: Options): PageCheck {
  const now = history[history.length - 1];
  const ruledOut = new Set(dismissed);
  const findPlaces = placeFinder(
    history.map((f) => f.place).filter((p, i, all) => p.trim() !== "" && all.findIndex((q) => samePlace(p, q)) === i),
  );
  const hits: Record<Kind, Hit[]> = { date: [], time: [], place: [] };
  const weekdays: { line: string; at: ReturnType<typeof findWeekdays>[number] }[] = [];
  let namesDate = false;
  let heading: DateMention | null = null;
  const clock24 = usesClock24(text);
  const otherVenues: { line: string; at: { start: number; end: number } }[] = [];

  const add = (kind: Kind, line: string, mentions: Mention[]) => {
    for (const m of mentions) {
      hits[kind].push({ ...clip(line, m.start, m.end), status: m.status, replacement: m.replacement, key: `${kind}:${keyOf(line)}` });
    }
  };
  for (const line of new Set(toLines(text))) {
    const dates = findDates(line, (day, month, year) => history.some((f) => sameDay(f.date, day, month, year)));
    namesDate ||= dates.length > 0;
    const times = findTimes(line, { tz, date: now.date, clock24 });
    const zoned = times.find((t) => t.offset !== null);
    // 3 AM in Delhi is still the evening before in London, and a page that names its zone gives its own date.
    const local = zoned ? history.map((f) => ({ ...f, date: dateIn(zoned.offset!, f, tz) })) : history;
    add("date", line, dates.map((d) => judgeDate(line, d, local)));
    add("date", line, findCalledOff(line).map((at) => ({ ...at, status: "calledOff", replacement: null })));
    for (const at of findWeekdays(line)) if (!dates.some((d) => at.start < d.end && at.end > d.start)) weekdays.push({ line, at });

    const isOurs = (at: { start: number; end: number }) => {
      const date = governingDate(line, at, dates);
      return date === null || (!isAboutThePage(line, date) && local.some((f) => saysDate(date, f.date)));
    };
    // In a list, a line with no date of its own belongs to the date it sits under.
    const underOther = dates.length === 0 && heading !== null && !history.some((f) => saysDate(heading!, f.date));
    if (dates.length > 0) heading = dates[0].start < 12 && line.length <= 40 && !isAboutThePage(line, dates[0]) ? dates[0] : null;
    const isNow = (m: { status: HitStatus }) => m.status === "current";
    const judged = times.map((t) => {
      const status: HitStatus = saysTime(t, now.time, now.date, tz)
        ? "current"
        : history.some((f) => saysTime(t, f.time, f.date, tz)) ? "old" : "other";
      const was = history.findLast((f) => saysTime(t, f.time, f.date, tz)) ?? now;
      const replacement = status === "current" ? null : rewriteTime(t, was.time, now.time, now.date, tz);
      const ours = isOurs(t) && !isForCrew(line, t) && !(status === "current" && underOther);
      const claim = status === "other" && ours && (isStartClaim(line, t) || isBesideDate(dates, t)) && !isRetracted(line, t, true);
      return settle(line, { start: t.start, end: t.end, status: claim ? "claim" : status, replacement }, ours);
    });
    // "Doors 6:15, show starts 7" gives two times on purpose.
    const paired = judged.some(isNow);
    add("time", line, judged.map((m): Mention => (m.status === "claim" && paired && sameSentence(line, judged.find(isNow)!, m) ? { ...m, status: "other" } : m)));
    add("place", line, findPlaces(line).map((p) => {
      const status: HitStatus = samePlace(p.place, now.place) ? "current" : "old";
      const replacement = (status === "current" && p.certain) || hasAddressAfter(line, p.end) ? null : now.place;
      return settle(line, { start: p.start, end: p.end, status, replacement }, p.certain && isOurs(p) && !isAfterwards(line, p) && !(status === "current" && underOther));
    }));
    const venue = findOtherVenue(line);
    if (venue) otherVenues.push({ line, at: venue });
  }
  if (!namesDate) for (const { line, at } of doubtfulWeekdays(weekdays, history, now)) add("date", line, [{ ...at, status: "other", replacement: null }]);

  else for (const { line, at } of weekdays) if (at.weekday !== weekdayOf(now.date) && isThisDay(line, at)) add("date", line, [{ ...at, status: "claim", replacement: null }]);
  if (now.place !== "" && hits.place.length === 0) for (const { line, at } of otherVenues) add("place", line, [{ ...at, status: "other", replacement: null }]);

  let ignored = 0;
  const finish = (kind: Kind): Finding => {
    const kept = hits[kind].filter((h) => h.status === "current" || !ruledOut.has(h.key));
    const finding = judge(kept);
    if (kept.length < hits[kind].length && judge(hits[kind]).verdict !== finding.verdict) ignored += hits[kind].length - kept.length;
    return finding;
  };
  return { date: finish("date"), time: finish("time"), place: finish("place"), ignored };
}

function sameDay(date: string, day: number, month: number, year: number) {
  const d = parseDate(date);
  return d.day === day && d.month === month && d.year === year;
}

/** "Sat 16 Jan, 7 AM" promises a time as plainly as "starts at 7 AM". */
const isBesideDate = (dates: DateMention[], at: { start: number }) => dates.some((d) => at.start >= d.end && at.start - d.end <= 3);

/** The date this moment has in another zone. */
function dateIn(offset: number, { date, time }: Facts, tz: string): string {
  return addDays(date, Math.floor((toMinutes(time) - zoneOffset(tz, date) + offset) / 1440));
}

const sameSentence = (line: string, a: { start: number; end: number }, b: { start: number; end: number }) =>
  !/[.!?]\s/.test(line.slice(Math.min(a.end, b.end), Math.max(a.start, b.start)).replace(/[ap]\.m\./gi, ""));

/** Anything in doubt becomes "other": it is neither proof that the page is right nor that it is wrong. */
function settle(line: string, m: Mention, isAboutUs: boolean): Mention {
  if (m.status === "other" || m.status === "claim") return m;
  return isAboutUs && !isUnsettled(line, m) && !isRetracted(line, m, m.status === "old") ? m : { ...m, status: "other" };
}

function judgeDate(line: string, d: DateMention, history: Facts[]): Mention {
  const now = history[history.length - 1];
  const aboutPage = isAboutThePage(line, d);
  const status: HitStatus = saysDate(d, now.date)
    ? d.weekday !== null && d.weekday !== weekdayOf(now.date) ? "weekday" : "current"
    : history.some((f) => saysDate(d, f.date)) ? "old" : isDayClaim(line, d) && !aboutPage ? "claim" : "other";
  const replacement = status === "current" ? null : rewriteDate(d, line.slice(d.start, d.end), now.date);
  return settle(line, { start: d.start, end: d.end, status, replacement }, !aboutPage);
}

/** On a page with no date, a weekday from an earlier version, or only wrong weekdays, needs a look. */
function doubtfulWeekdays<T extends { at: { weekday: number } }>(named: T[], history: Facts[], now: Facts): T[] {
  const today = weekdayOf(now.date);
  const before = new Set(history.map((f) => weekdayOf(f.date)));
  const namesToday = named.some((n) => n.at.weekday === today);
  return named.filter((n) => n.at.weekday !== today && (!namesToday || before.has(n.at.weekday)));
}

const HITS_KEPT = 24;
const RANK: Record<HitStatus, number> = { old: 0, weekday: 1, calledOff: 2, claim: 3, other: 4, current: 5 };

function judge(hits: Hit[]): Finding {
  const has = (status: HitStatus) => hits.some((h) => h.status === status);
  let verdict: Verdict = "silent";
  if (has("weekday") || (has("current") && has("old"))) verdict = "both";
  else if (has("old")) verdict = "stale";
  else if (has("calledOff") || has("claim")) verdict = "other";
  else if (has("current")) verdict = "current";
  else if (has("other")) verdict = "other";
  // What is wrong comes first, so a busy page cannot push it out of the part people see.
  const order = [...hits].sort((a, b) => RANK[a.status] - RANK[b.status]);
  return { verdict, hits: order.slice(0, HITS_KEPT) };
}

/** One answer for the whole page: the worst thing it says. A page that leaves out what changed is not right. */
export function worst(check: PageCheck, history: Facts[]): PageVerdict {
  const now = history[history.length - 1];
  const says = (v: Verdict) => KINDS.some((k) => check[k].verdict === v);
  const problem = (["stale", "both", "other"] as const).find(says);
  if (problem) return problem;
  if (check.ignored > 0) return "ignored";
  const leavesOutChange = KINDS.some((k) => check[k].verdict === "silent" && history.some((f) => f[k] !== now[k]));
  return leavesOutChange || !says("current") ? "silent" : "current";
}
