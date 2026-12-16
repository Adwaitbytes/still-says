import type { DateMention } from "./dates";

type Span = { start: number; end: number };

const ABBREVIATION = /(?:^|[\s(,])(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mon|tues?|wed|thurs?|fri|sat|sun|st|no|[ap]\.?m|[ap])\.$/i;

/** The sentence around a mention. "Sat. 19 Dec. at 6 p.m. sharp" is one sentence. */
function sentenceAround(line: string, at: Span): Span {
  let start = 0;
  for (const m of line.matchAll(/[.!?;](?=\s)/g)) {
    const stop = m.index + 1;
    if (stop > at.start && stop < at.end) continue;
    if (m[0] === "." && ABBREVIATION.test(line.slice(Math.max(0, stop - 8), stop))) continue;
    if (stop <= at.start) start = stop;
    else return { start, end: stop };
  }
  return { start, end: line.length };
}

const MOVED = String.raw`\b(?:moved|changed|shifted|pushed|switched|rescheduled|postponed|updated|delayed|brought forward)\b`;
const LINKING = String.raw`(?:\s+(?:on|at|in|the|from|for|starting|start|starts|scheduled|planned|to be|held|happening))*`;
const RETRACTED = new RegExp(
  String.raw`(?:\b(?:was|were|previously|formerly|originally|instead of|rather than|no longer|earlier(?: (?:venue|date|time))?|isn['’]t|not|old(?: (?:time|date|venue))?|${MOVED}[^.;]{0,40}\bfrom)${LINKING})\s*[:(]?\s*$`,
  "i",
);
const MOVED_FROM = new RegExp(String.raw`${MOVED}(?:[^.;]{0,40}\bfrom\b|\s*[:–-])(?:(?!\bto\b|→|->|[.;]).){0,60}$`, "i");
const ARROW = /^\s*\)?\s*(?:→|➡|⟶|->|=>)/;
const ARROW_LATER = /^[^.;→]{0,25}(?:→|➡|⟶|->|=>)/;

const GONE = /^[^.;]{0,30}\b(?:(?:has|have) (?:now )?(?:been )?(?:moved|changed|shifted|rescheduled|postponed|closed|shut)|(?:is|are) (?:closed|unavailable|no longer)|now (?:at|on|in|starts?|begins)|remains? valid)\b/i;
const UNSETTLED = /^\s*[-–([]?\s*(?:tbc|tba|tentative|provisional|to be (?:confirmed|announced))\b/i;

/** The page itself says this value no longer holds, as in "moved from 6:30 PM" or "(was 6:30 PM)". */
export function isRetracted(line: string, at: Span, wasTrueOnce: boolean): boolean {
  const before = line.slice(Math.max(0, at.start - 120), at.start);
  const after = line.slice(at.end, at.end + 40);
  return RETRACTED.test(before) || ARROW.test(after) || (wasTrueOnce && (MOVED_FROM.test(before) || ARROW_LATER.test(after) || GONE.test(after)));
}

/** "7 PM (TBC)" is not a promise. */
export const isUnsettled = (line: string, at: Span) => UNSETTLED.test(line.slice(at.end, at.end + 30));

/** "moved from 6:30 PM to 7:30 PM" names two start times, not one range. */
export const isMoveNotice = (before: string) => MOVED_FROM.test(before.slice(-120));

const CREW = String.raw`(?:sound\s?-?check|load[- ]?in|set[- ]?up|rehearsals?|crew|staff|volunteers?)`;
const CREW_BEFORE = new RegExp(String.raw`\b${CREW}\b[^.;,\d]{0,20}$`, "i");
const CREW_AFTER = new RegExp(String.raw`^\s*(?:[:–—-]\s*)?${CREW}\b`, "i");

const LATER_ON = /\b(?:after ?part(?:y|ies)|afterwards|after the (?:show|event|talks?))\b[^.;]{0,30}$/i;

/** Where people go once it is over. */
export const isAfterwards = (line: string, at: Span) => LATER_ON.test(line.slice(Math.max(0, at.start - 60), at.start));

/** A time meant for the people putting the event on. */
export const isForCrew = (line: string, at: Span) =>
  CREW_BEFORE.test(line.slice(Math.max(0, at.start - 50), at.start)) || CREW_AFTER.test(line.slice(at.end, at.end + 30));

const ABOUT_THE_PAGE =
  /\b(?:posted|published|updated|modified|edited|created|added|uploaded|(?:rsvp|register|book|apply|order) (?:by|before)|deadline|on sale|(?:bought|purchased|booked) for|(?:pricing|offer|registration|applications?|entries) (?:ends?|closes?)|sales? (?:ends?|opens?|starts?))\b[^.;\d]{0,20}$/i;

/** A date about the page or the tickets, as in "Posted 6 March", not about the event. */
export const isAboutThePage = (line: string, at: Span) => ABOUT_THE_PAGE.test(line.slice(Math.max(0, at.start - 60), at.start));

/** The date a time or place belongs to: the last one before it in the sentence, otherwise the next one. */
export function governingDate(line: string, at: Span, dates: DateMention[]): DateMention | null {
  if (dates.length === 0) return null;
  const sentence = sentenceAround(line, at);
  const near = dates.filter((d) => d.start >= sentence.start && d.end <= sentence.end);
  return near.filter((d) => d.end <= at.start).at(-1) ?? near.find((d) => d.start >= at.end) ?? null;
}

const CALLED_OFF =
  /\b(?:cancell?ed|postponed|called[- ]off|(?:will not|won['’]t) (?:now )?(?:take place|go ahead|happen)|on hold|rescheduled(?=[^.;]{0,40}\b(?:announced|tba|tbc|soon|later)\b)|(?:date|time|venue|location|place)s? (?:may|might|could) (?:still )?change|online only|only online|on zoom only)\b/gi;
const NOT_A_FACT = /\b(?:if|unless|when|once|be|not|never|until|isn['’]t|hasn['’]t been|wasn['’]t)(?:\s+\w+){0,2}\s*$/i;
const ABOUT_TICKETS = /^\s+(?:tickets?|orders?|bookings?|reservations?|(?:to|from|until|till)\b(?! further notice))/i;

/** Where a line says the event is off, or not settled. "Postponed to Sunday" is a move, and "if cancelled" is a policy. */
export function findCalledOff(line: string): Span[] {
  return [...line.matchAll(CALLED_OFF)]
    .map((m) => ({ start: m.index, end: m.index + m[0].length }))
    .filter((at) => !NOT_A_FACT.test(line.slice(Math.max(0, at.start - 40), at.start)) && !ABOUT_TICKETS.test(line.slice(at.end)));
}

const START_CUE = /\b(?:starts?|starting|begins?|beginning|commences?|curtain|kick-?off|show ?time)\b[^.;,\d]{0,16}$/i;
const DAY_CUE = /\b(?:see you|join us|happening|takes place|held)\b[^.;,\d]{0,12}$/i;
const THIS_DAY = /\b(?:see you|join us|this|next|coming)(?: on)?(?: this)?\s+$/i;

/** Words that promise when the event is, so a value that differs is a contradiction and not just another time. */
export const isStartClaim = (line: string, at: Span) => START_CUE.test(line.slice(Math.max(0, at.start - 40), at.start));
export const isDayClaim = (line: string, at: Span) => DAY_CUE.test(line.slice(Math.max(0, at.start - 40), at.start));
export const isThisDay = (line: string, at: Span) => THIS_DAY.test(line.slice(Math.max(0, at.start - 30), at.start));

const VENUE_LABEL = /^\W*(?:venue|location|where|place)\s*[:–-]\s*(\S.*)$/i;
const NAMED_VENUE =
  /\b(?:at|@)\s+(?:the\s+)?((?:[A-Z][\w'’]*\s+){1,4}(?:Hall|Centre|Center|Theatre|Theater|Auditorium|Library|Park|Museum|Club|Hotel|Stadium|Arena|School|College|Church|Gallery|Studios?))\b/;

/** A venue named on a page that never names ours. */
export function findOtherVenue(line: string): Span | null {
  const m = VENUE_LABEL.exec(line) ?? NAMED_VENUE.exec(line);
  if (!m) return null;
  const start = m.index + m[0].lastIndexOf(m[1]);
  return { start, end: start + m[1].length };
}
