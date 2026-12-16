import { MONTHS, WEEKDAYS, isRealDate, pad, parseDate, weekdayOf } from "./clock";

type Part = { kind: "weekday" | "day" | "month" | "year"; start: number; end: number };

export type DateMention = {
  start: number;
  end: number;
  day: number;
  month: number;
  year: number | null;
  weekday: number | null;
  parts: Part[];
  /** The mention covers several days, so one new date cannot be written into it. */
  multiDay: boolean;
};

const MONTH = String.raw`(?<month>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?`;
const WEEKDAY = String.raw`(?<weekday>sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?)\b\.?`;
const DAY = String.raw`(?<day>\d{1,2})(?:st|nd|rd|th)?`;
const MORE = String.raw`(?<more>\s?(?:-|–|—|&|and|to)\s?\d{1,2}(?:st|nd|rd|th)?(?![\d:.]|\s?[ap]\.?m))?`;
const YEAR = String.raw`(?:,?\s+(?<year>20\d\d|19\d\d)(?!\s?(?:h|hrs?|hours|uhr)\b))?`;

const FORMS = [
  new RegExp(String.raw`\b(?:${WEEKDAY},?\s+(?:the\s+)?)?(?<![\d:.])${DAY}${MORE}\s+(?:of\s+)?${MONTH}${YEAR}(?!\d)`, "dgi"),
  new RegExp(String.raw`\b(?:${WEEKDAY},?\s+)?${MONTH}\s+${DAY}(?!\d|:\d)${MORE}${YEAR}(?!\d)`, "dgi"),
  /(?<![\d/-])(?<year>20\d\d)-(?<month>\d\d)-(?<day>\d\d)(?![\d-])/dg,
];
const NUMERIC = /(?<![\d/.-])(?<a>\d{1,2})(?<sep>[/.-])(?<b>\d{1,2})\k<sep>(?<year>20\d\d|\d\d)(?![\d/.-])/dg;

const monthIndex = (word: string) => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === word.slice(0, 3).toLowerCase()) + 1;
const weekdayIndex = (word: string) => WEEKDAYS.findIndex((d) => d.slice(0, 3).toLowerCase() === word.slice(0, 3).toLowerCase());

const AFTER = new RegExp(String.raw`^,?\s*\(?${WEEKDAY}(?!,?\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH.replace("?<month>", "?:")}|,?\s+${MONTH.replace("?<month>", "?:")})`, "i");

/** "24 January, Sunday", unless the weekday belongs to a date that follows it. */
function weekdayAfter(text: string, from: number) {
  const m = AFTER.exec(text.slice(from, from + 30));
  const word = m?.groups?.weekday;
  if (!m || !word || !/^[A-Z]/.test(word)) return null;
  const start = from + m[0].indexOf(word);
  const close = start + word.length;
  return { start, close, end: m[0].includes("(") && text[close] === ")" ? close + 1 : close, weekday: weekdayIndex(word) };
}

/** @param isKnown tells day-first from month-first when a numeric date could be either. */
export function findDates(line: string, isKnown: (day: number, month: number, year: number) => boolean): DateMention[] {
  const text = line.replace(/https?:\/\/\S+/gi, (url) => " ".repeat(url.length));
  const found: DateMention[] = [];
  const overlaps = (s: number, e: number) => found.some((f) => s < f.end && e > f.start);

  for (const form of FORMS) {
    for (const m of text.matchAll(form)) {
      const g = m.groups!;
      const at = m.indices!.groups!;
      const trailing = g.weekday ? null : weekdayAfter(text, m.index + m[0].length);
      const end = trailing?.end ?? m.index + m[0].length;
      const day = Number(g.day);
      const month = /^\d/.test(g.month) ? Number(g.month) : monthIndex(g.month);
      const year = g.year ? Number(g.year) : null;
      if (overlaps(m.index, end) || !isRealDate(year ?? 2028, month, day)) continue;
      const parts = (["weekday", "day", "month", "year"] as const).flatMap((kind) =>
        at[kind] ? [{ kind, start: at[kind][0] - m.index, end: at[kind][1] - m.index }] : [],
      );
      if (trailing) parts.push({ kind: "weekday", start: trailing.start - m.index, end: trailing.close - m.index });
      found.push({
        start: m.index, end, day, month, year, parts,
        weekday: g.weekday ? weekdayIndex(g.weekday) : (trailing?.weekday ?? null),
        multiDay: Boolean(g.more),
      });
    }
  }
  for (const m of text.matchAll(NUMERIC)) {
    const g = m.groups!;
    const at = m.indices!.groups!;
    const trailing = weekdayAfter(text, m.index + m[0].length);
    const end = trailing?.end ?? m.index + m[0].length;
    const year = g.year.length === 2 ? 2000 + Number(g.year) : Number(g.year);
    const [a, b] = [Number(g.a), Number(g.b)];
    const dayFirst = isRealDate(year, b, a);
    const monthFirst = isRealDate(year, a, b);
    if (overlaps(m.index, end) || (!dayFirst && !monthFirst)) continue;
    const useDayFirst = dayFirst && (!monthFirst || isKnown(a, b, year) || !isKnown(b, a, year));
    const [dayAt, monthAt] = useDayFirst ? [at.a, at.b] : [at.b, at.a];
    found.push({
      start: m.index, end, year, weekday: trailing?.weekday ?? null, multiDay: false,
      day: useDayFirst ? a : b,
      month: useDayFirst ? b : a,
      parts: [
        { kind: "day", start: dayAt[0] - m.index, end: dayAt[1] - m.index },
        { kind: "month", start: monthAt[0] - m.index, end: monthAt[1] - m.index },
        { kind: "year", start: at.year[0] - m.index, end: at.year[1] - m.index },
        ...(trailing ? [{ kind: "weekday" as const, start: trailing.start - m.index, end: trailing.close - m.index }] : []),
      ],
    });
  }
  return found.sort((x, y) => x.start - y.start);
}

/** Weekdays named with no date beside them, as in "this Saturday". */
export function findWeekdays(line: string) {
  return [...line.matchAll(new RegExp(String.raw`\b${WEEKDAY}`, "gi"))]
    .filter((m) => m[0].length > 4)
    .map((m) => ({ start: m.index, end: m.index + m[0].length, weekday: weekdayIndex(m[0]) }));
}

export function saysDate(m: DateMention, date: string): boolean {
  const d = parseDate(date);
  return m.day === d.day && m.month === d.month && (m.year === null || m.year === d.year);
}

/** Swaps only the weekday, day, month and year, leaving the page's punctuation and order alone. */
export function rewriteDate(m: DateMention, raw: string, date: string): string | null {
  if (m.multiDay) return null;
  const d = parseDate(date);
  let out = raw;
  for (const part of [...m.parts].sort((a, b) => b.start - a.start)) {
    const was = raw.slice(part.start, part.end);
    let now: string;
    if (part.kind === "weekday") now = likeWord(was, WEEKDAYS[weekdayOf(date)]);
    else if (part.kind === "month") now = /^\d/.test(was) ? likeNumber(was, d.month) : likeWord(was, MONTHS[d.month - 1]);
    else if (part.kind === "year") now = was.length === 2 ? pad(d.year % 100) : String(d.year);
    else now = likeNumber(was, d.day);
    out = out.slice(0, part.start) + now + fixOrdinal(out.slice(part.end), part.kind === "day" ? d.day : null);
  }
  return out;
}

const likeNumber = (was: string, n: number) => (was.length === 2 && (was.startsWith("0") || n < 10 && Number(was) < 10) ? pad(n) : String(n));

function likeWord(was: string, full: string): string {
  const short = was.length <= 5 && was.length < full.length && !isFullName(was);
  const word = short ? full.slice(0, 3) : full;
  if (was === was.toUpperCase()) return word.toUpperCase();
  return was[0] === was[0].toLowerCase() ? word.toLowerCase() : word;
}
const isFullName = (w: string) => [...WEEKDAYS, ...MONTHS].some((n) => n !== "May" && n.toLowerCase() === w.toLowerCase());

function fixOrdinal(rest: string, day: number | null): string {
  if (day === null) return rest;
  return rest.replace(/^(st|nd|rd|th)\b/i, (was) => {
    const teen = day % 100 >= 11 && day % 100 <= 13;
    const suffix = teen ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
    return was === was.toUpperCase() ? suffix.toUpperCase() : suffix;
  });
}
