import { describe, expect, it } from "vitest";
import { checkPage, toLines, worst, type Facts, type Kind } from "./facts";

const OLD: Facts = { date: "2026-12-19", time: "18:30", place: "Lakeview Hall, Room 2" };
const tz = "Asia/Kolkata";

function check(text: string, next: Partial<Facts>, kind: Kind, dismissed: string[] = []) {
  return checkPage(text, [OLD, { ...OLD, ...next }], { tz, dismissed })[kind];
}

describe("start time", () => {
  const moved = { time: "19:30" };
  it.each([
    ["Doors 6:30 PM", "6:30 PM", "7:30 PM"],
    ["Doors 6.30pm sharp", "6.30pm", "7.30pm"],
    ["Starts 18:30 hrs", "18:30", "19:30"],
    ["Reporting 1830 hrs", "1830", "1930"],
    ["6:30 p.m. onwards", "6:30 p.m.", "7:30 p.m."],
    ["6:30 – 9:00 PM", "6:30", "7:30"],
    ["Doors at 6:30, talks after", "6:30", "7:30"],
    ["Stream begins 13:00 UTC", "13:00 UTC", "14:00 UTC"],
    ["Stream begins 1 PM GMT", "1 PM GMT", "2 PM GMT"],
    ["6:30 PM IST", "6:30 PM IST", "7:30 PM IST"],
    ["2 PM GMT+1", "2 PM GMT+1", "3 PM GMT+1"],
  ])("finds the old time in %j", (text, said, fix) => {
    const r = check(text, moved, "time");
    expect(r.verdict).toBe("stale");
    const hit = r.hits[0];
    expect(hit.line.slice(hit.start, hit.end)).toBe(said);
    expect(hit.replacement).toBe(fix);
  });

  it("adds minutes only when the new time needs them", () => {
    const history = [{ ...OLD, time: "19:00" }, { ...OLD, time: "20:15" }];
    expect(checkPage("7 PM", history, { tz }).time.hits[0].replacement).toBe("8:15 PM");
    const back = [{ ...OLD, time: "19:30" }, { ...OLD, time: "20:00" }];
    expect(checkPage("7:30pm", back, { tz }).time.hits[0].replacement).toBe("8:00pm");
  });

  it("keeps a range readable when the start crosses noon", () => {
    const history = [{ ...OLD, time: "13:00" }, { ...OLD, time: "11:30" }];
    expect(checkPage("1 - 3 PM", history, { tz }).time.hits[0].replacement).toBe("11:30 AM");
  });

  it("reads 7-9pm as a 7pm start, not 9pm", () => {
    expect(check("Workshop 7-9pm", { time: "19:00" }, "time").verdict).toBe("current");
    expect(check("Workshop 7-9pm", { time: "21:00" }, "time").verdict).toBe("other");
  });

  it("reads 11-1pm as an 11am start", () => {
    expect(check("Brunch 11-1pm", { time: "11:00" }, "time").verdict).toBe("current");
  });

  it("understands noon and midnight", () => {
    expect(check("Meet at noon", { time: "12:00" }, "time").verdict).toBe("current");
    expect(check("Ends at midnight", { time: "00:00" }, "time").verdict).toBe("silent");
  });

  it("clears a page that shows only the new time", () => {
    expect(check("Doors 7:30 PM", moved, "time").verdict).toBe("current");
  });

  it("flags a page that shows both times", () => {
    expect(check("Doors 7:30 PM\nFAQ: we start at 6:30 PM", moved, "time").verdict).toBe("both");
  });

  it("says something else when the time was never ours", () => {
    expect(check("Doors 5:00 PM", moved, "time").verdict).toBe("other");
  });

  it("does not let unrelated times drown out the right one", () => {
    expect(check("Doors 7:30 PM\nAfterparty 11 PM", moved, "time").verdict).toBe("current");
  });

  it.each(["See you on Saturday evening", "Version 18.30 is out", "Tickets Rs 6.30", "https://x.test/18:30/a", "Call 98 6300 1830", "Python 3.10 pm2"])(
    "stays silent on %j",
    (text) => expect(check(text, moved, "time").verdict).toBe("silent"),
  );
});

describe("date", () => {
  const moved = { date: "2026-12-20" };
  it.each([
    ["Saturday, 19 December 2026", "Saturday, 19 December 2026", "Sunday, 20 December 2026"],
    ["Sat, Dec 19", "Sat, Dec 19", "Sun, Dec 20"],
    ["December 19th, 2026", "December 19th, 2026", "December 20th, 2026"],
    ["19th of December", "19th of December", "20th of December"],
    ["SAT 19 DEC", "SAT 19 DEC", "SUN 20 DEC"],
    ["Sat, Dec 19: Synth Night", "Sat, Dec 19", "Sun, Dec 20"],
    ["2026-12-19", "2026-12-19", "2026-12-20"],
    ["19/12/2026", "19/12/2026", "20/12/2026"],
    ["12/19/26", "12/19/26", "12/20/26"],
    ["19.12.2026", "19.12.2026", "20.12.2026"],
    ["19 & 20 December 2026", "19 & 20 December 2026", null],
  ])("finds the old date in %j", (text, said, fix) => {
    const hit = check(text, moved, "date").hits[0];
    expect(hit.status).toBe("old");
    expect(hit.line.slice(hit.start, hit.end)).toBe(said);
    expect(hit.replacement).toBe(fix);
  });

  it("rewrites the month and the ordinal", () => {
    expect(check("Sat Dec 19th", { date: "2027-01-02" }, "date").hits[0].replacement).toBe("Sat Jan 2nd");
  });

  it("catches a weekday left behind after the number was fixed", () => {
    const r = check("Saturday, 20 December", moved, "date");
    expect(r.verdict).toBe("both");
    expect(r.hits[0]).toMatchObject({ status: "weekday", replacement: "Sunday, 20 December" });
  });

  it("ignores the same day in another year", () => {
    expect(check("Founded 19 December 2019", moved, "date").verdict).toBe("other");
  });

  it("reads a range by its first day", () => {
    const r = checkPage("May 12–18, 2027", [{ ...OLD, date: "2027-05-12" }], { tz });
    expect(r.date.verdict).toBe("current");
  });

  it("asks about a bare weekday that fits only the old date", () => {
    expect(check("See you this Saturday!", moved, "date").verdict).toBe("other");
    expect(check("See you this Sunday!", moved, "date").verdict).toBe("silent");
  });

  it("does not read 12:30 or 5/6 stars as dates", () => {
    expect(check("12:30 and 5/6 stars", moved, "date").verdict).toBe("silent");
  });
});

describe("place", () => {
  const moved = { place: "Bharat Bhavan, Studio 1" };
  it("finds the old place through punctuation and case", () => {
    const r = check("Venue: LAKEVIEW HALL (Room 2), Bhopal", moved, "place");
    expect(r.verdict).toBe("stale");
    expect(r.hits[0].line.slice(r.hits[0].start, r.hits[0].end)).toBe("LAKEVIEW HALL (Room 2)");
  });
  it("finds it by name alone", () => {
    expect(check("See you at Lakeview Hall", moved, "place").verdict).toBe("stale");
  });
  it("does not confuse two rooms in the same building", () => {
    const sameHall = { place: "Lakeview Hall, Room 21" };
    expect(check("Lakeview Hall, Room 2", sameHall, "place").verdict).toBe("stale");
    expect(check("Lakeview Hall, Room 21", sameHall, "place").verdict).toBe("current");
    expect(check("Lakeview Hall", sameHall, "place").verdict).toBe("other");
  });
  it("folds accents and street abbreviations", () => {
    const h = [{ ...OLD, place: "Café Réunion, 4 Hill Street" }];
    expect(checkPage("Cafe Reunion, 4 Hill St.", h, { tz }).place.verdict).toBe("current");
  });
  it("is silent when no place is named", () => {
    expect(check("Bring a laptop", moved, "place").verdict).toBe("silent");
  });
});

describe("page text", () => {
  it("reads through markdown", () => {
    expect(toLines("## **When:** 6:30 *PM*\n![x](a.png)\n[Map](https://m.test)\n| Time | 7 PM |")).toEqual([
      "When: 6:30 PM",
      "Map",
      "Time 7 PM",
    ]);
  });
  it("lets a person rule out one sentence, and only that sentence", () => {
    const text = "Doors 7:30 PM\nOur other meetup starts 6:30 PM";
    const first = check(text, { time: "19:30" }, "time");
    const old = first.hits.find((h) => h.status === "old")!;
    const now = { ...OLD, time: "19:30" };
    const page = checkPage(text, [OLD, now], { tz, dismissed: [old.key] });
    expect(page.time.verdict).toBe("current");
    expect(page.ignored).toBe(1);
    expect(worst(page, [OLD, now])).toBe("ignored");
    expect(check(text.replace("other", "own"), { time: "19:30" }, "time", [old.key]).verdict).toBe("both");
  });
  it("does not go back to calling a returned value old", () => {
    const history = [OLD, { ...OLD, time: "19:30" }, OLD];
    expect(checkPage("6:30 PM", history, { tz }).time.verdict).toBe("current");
    expect(checkPage("7:30 PM", history, { tz }).time.verdict).toBe("stale");
  });
});

describe("hostile or enormous pages", () => {
  const history = Array.from({ length: 20 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, time: `18:${String(i).padStart(2, "0")}`, place: `Hall ${i}, Room ${i}` }));
  const fill = (unit: string) => unit.repeat(Math.ceil(60_000 / unit.length)).slice(0, 60_000);
  it.each(["Sat, Dec 19 at 6:30 PM – 9 PM, Hall 3. ", "![[", "[a](", "*a", "1 - ", "Sat ", "19 & "])("checks 60 KB of %j quickly", (unit) => {
    const started = performance.now();
    const r = checkPage(fill(unit), history, { tz });
    expect(performance.now() - started).toBeLessThan(400);
    for (const kind of ["date", "time", "place"] as const) expect(r[kind].hits.length).toBeLessThanOrEqual(24);
  });
  it("checks 40 KB of short lines that all name a place quickly", () => {
    const text = Array.from({ length: 2_500 }, (_, i) => `Hall ${i % 20} at ${i}`).join("\n");
    const started = performance.now();
    checkPage(text, history, { tz });
    expect(performance.now() - started).toBeLessThan(400);
  });
  it("checks thousands of times with a named zone quickly", () => {
    const text = Array.from({ length: 2_500 }, (_, i) => `${i} 6:30 PM GMT`).join("\n");
    const started = performance.now();
    checkPage(text, history, { tz });
    expect(performance.now() - started).toBeLessThan(400);
  });
  it("still finds an old time at the far end of one very long line", () => {
    const text = `${"We welcome everyone who likes music and the lake. ".repeat(200)}Doors 6:30 PM`;
    const r = check(text, { time: "19:30" }, "time");
    expect(r.verdict).toBe("stale");
    expect(r.hits[0].line).toBe("… Doors 6:30 PM");
  });
});

/** Every case below was found by a reviewer trying to make the checker approve or accuse the wrong thing. */
describe("never approves what it cannot be sure of", () => {
  const KILN: Facts = { date: "2026-12-19", time: "18:30", place: "Kiln House, Studio 2" };
  const later = { ...KILN, time: "19:30" };
  const whole = (text: string, history = [KILN, later]) => worst(checkPage(text, history, { tz }), history);

  it.each([
    "Sat Dec 19 630pm kiln house",
    "Sat 19 Dec, from 18h30, Kiln House",
    "Sat 19 Dec 6：30 PM Kiln House Studio 2",
    "Come at half past six on Saturday 19 December, Kiln House.",
    "Sat 19 Dec, six thirty pm, Kiln House",
    "Sat 19 Dec, 18.30 Uhr, Kiln House",
    "Sat 19 Dec, doors 6.30, Kiln House",
    "Sat 19 Dec, half-past six in the evening",
  ])("finds the old time in %j", (text) => expect(whole(text)).toBe("stale"));

  it.each([
    ["another room", "Sat 19 Dec 7:30 PM at Kiln House Studio 3"],
    ["another building", "Sat 19 Dec 7:30 PM at Grand Kiln House"],
    ["a cancelled event", "Cancelled: Lakeside Synth Night, Sat 19 Dec, 7:30 PM, Kiln House Studio 2"],
    ["a postponed event", "NOT on 19 December. Postponed, new date soon. Was 7:30 PM."],
    ["the wrong weekday with no date", "Synth Night, Sunday, 7:30pm, Kiln House Studio 2"],
    ["the other half of the day", "See you at 7:30 tomorrow morning for setup. The show is on 19 Dec."],
    ["a time it never announced", "Sat 19 Dec, 20.00 Uhr, Kiln House"],
  ])("is not sure about %s", (_why, text) => expect(whole(text)).toBe("other"));

  it("does not call a page right when it leaves out the very thing that changed", () => {
    expect(whole("Sat 19 Dec, Kiln House, Studio 2. Time to be confirmed.")).toBe("silent");
    expect(whole("Sat 19 Dec, Kiln House, Studio 2", [KILN])).toBe("current");
  });

  it.each([
    "UPDATE: start moved from 6:30 PM to 7:30 PM! Kiln House Studio 2, 19 Dec",
    "We are no longer at 6:30pm, it now starts at 7:30pm on Sat 19 Dec.",
    "Sat 19 Dec, 7:30 PM (was 6:30 PM)",
    "Sat 19 Dec, 6:30 PM → 7:30 PM",
  ])("accepts an honest change notice: %j", (text) => expect(whole(text)).toBe("current"));

  it.each([
    "This week: Fri 18 Dec 8pm Jazz Trio. Sat 19 Dec 7:30pm Lakeside Synth Night, Kiln House Studio 2. Sun 20 Dec 6:30pm Poetry Slam.",
    "Sat 19 Dec. Soundcheck 6:30 PM (crew only), audience start 7:30 PM",
    "Sat 19 Dec 7:30 PM Kiln House Studio 2. Posted 12 December 2026 at 6:30 PM",
  ])("leaves other people's times alone: %j", (text) => expect(whole(text)).toBe("current"));

  it("ignores the day a post was published", () => {
    const a: Facts = { date: "2027-03-06", time: "18:30", place: "" };
    const b = { ...a, date: "2027-03-13" };
    expect(whole("Saturday 13 March, 6:30pm. Posted 6 March 2027", [a, b])).toBe("current");
  });

  it("still accuses when a notice and a forgotten line disagree", () => {
    expect(whole("Moved from 6:30 PM to 7:30 PM on 19 Dec\nDoors open 6:30 PM")).toBe("both");
  });
});

/** Written after the engine, to attack it. "Updated: Sat 19 Dec" could be the edit date or the event, so it is a question. */
describe("second round of attacks", () => {
  const O: Facts = { date: "2026-12-19", time: "18:30", place: "Kiln House, Studio 2" };
  const T = { ...O, time: "19:30" };
  const D = { ...O, date: "2026-12-20" };
  const P = { ...O, place: "Boat Shed, 4 Pier Road" };
  it.each<[string, Facts, string]>([
    ["Sat 19 Dec 1830 hrs, Kiln House", T, "stale"],
    ["Sat 19 Dec 1930 hrs, Kiln House", T, "current"],
    ["Dec 19 - 6:30pm @ Kiln House", T, "stale"],
    ["Dec 19 – 7:30pm @ Kiln House", T, "current"],
    ["Saturday night! 19 Dec. 6:30. Kiln House", T, "stale"],
    ["Sat 19 Dec 6:30pm. Was great last year too. Kiln House", T, "stale"],
    ["Postponed to Sunday 20 December, 6:30 PM, Kiln House", D, "current"],
    ["Now Sunday 20 December (not 19 December), 6:30 PM", D, "current"],
    ["Sat 19 Dec ➡ Sun 20 Dec, 6:30 PM", D, "current"],
    ["Refunds if cancelled. Sun 20 Dec 6:30 PM", D, "current"],
    ["The show will not be cancelled. Sun 20 Dec 6:30 PM", D, "current"],
    ["Tickets on sale until 10 December. Doors 6:30 PM, Sat 19 December", T, "stale"],
    ["19 Dec at Boat Shed, 4 Pier Rd, 6:30pm", P, "current"],
    ["19 Dec, Boat Shed (moved from Kiln House), 6:30pm", P, "current"],
    ["19 Dec, Kiln House has closed so we are at Boat Shed, 6:30pm", P, "current"],
    ["19 Dec 6:30pm, meet near Kiln House", P, "other"],
    ["Every Saturday 6:30pm at Kiln House", D, "other"],
    ["𝟲:𝟯𝟬 𝗣𝗠 Sat 19 Dec", T, "stale"],
    ["~~6:30 PM~~ 7:30 PM Sat 19 Dec", T, "current"],
    ["Doors: 18:30 | Sat 19.12.2026", T, "stale"],
    ["Doors 7:30PM Sat 19 Dec\nKiln House, Studio 2\nCrew call 6:30 PM", T, "current"],
    ["Doors 7:30PM Sat 19 Dec until late. Bar from 6:30 PM", T, "both"],
    ["quarter to seven, Sat 19 Dec", { ...O, time: "18:45" }, "current"],
    ["6.30pm for 7.30pm, Sat 19 Dec", T, "both"],
    ["Event start time: 6:30 PM, Sat 19 Dec 2026. Last updated 12 Dec 2026", T, "stale"],
    ["Updated: Sat 19 Dec, 6:30 PM", T, "other"],
    ["Created by Lakeside. Sat 19 Dec, 7:30 PM", T, "current"],
    ["19th Dec 7:30 am", T, "other"],
    ["19 Dec 7.30", T, "silent"],
    ["We open at 7:30 PM but Dec 19 starts 6:30 PM", T, "both"],
    ["Starting time was changed to 7:30 PM, Sat 19 Dec", T, "current"],
    ["Not 7:30 PM! 6:30 PM on Sat 19 Dec", T, "stale"],
    ["Will not start before 7:30 PM, Sat 19 Dec", T, "current"],
    ["7:30 PM Sat 19 Dec, one for all, two of you", T, "current"],
    ["CANCELED Sat 19 Dec 7:30PM", T, "other"],
    ["This event has been cancelled. 19 Dec 7:30pm", T, "other"],
    ["The event is canceled. 19 Dec 7:30pm", T, "other"],
    ["19 Dec 7:30pm SOLD OUT", T, "current"],
    ["19 Dec 2025, 7:30pm Kiln House", T, "other"],
  ])("%j", (text, next, verdict) => {
    expect(worst(checkPage(text, [O, next], { tz }), [O, next])).toBe(verdict);
  });
});

/** Found by an independent reviewer who wrote down the right answer for 145 texts before running any. */
describe("third round: independent reviewer", () => {
  const B: Facts = { date: "2027-01-16", time: "18:00", place: "Rabindra Bhavan, Hall A" };
  const time = [B, { ...B, time: "19:00" }];
  const week = [B, { ...B, date: "2027-01-23" }];
  const day = [B, { ...B, date: "2027-01-24" }];
  const place = [B, { ...B, place: "Gandhi Bhavan Auditorium" }];
  const at = (text: string, history: Facts[], zone = tz) => worst(checkPage(text, history, { tz: zone }), history);

  it.each<[string, Facts[]]>([
    ["Sat 16 Jan, 7 PM, Rabindra Bhavan. FAQ: The show starts at 8 PM sharp.", time],
    ["Sat 16 January, 7 PM. See you on 17 January!", time],
    ["Sat 23 Jan, 6 PM. When is it? This Friday.", week],
    ["Sat 16 Jan 7 PM. Postponed until further notice", time],
    ["Sat 16 Jan 7 PM. Cancelled until further notice", time],
    ["RESCHEDULED - new date to be announced. Sat 16 Jan 7 PM", time],
    ["Sat 16 Jan 7 PM has been called-off", time],
    ["Sat 16 Jan 7 PM. The event will not take place.", time],
    ["Sat 16 Jan 7 PM. On hold until further notice", time],
    ["Sat 16 Jan, 7 PM at Town Hall, Indore", time],
    ["Sat 16 Jan, 7 PM. Online only, Zoom link in bio", time],
    ["Sat 16 Jan, 7 PM\nVenue: To be announced", time],
    ["Sat 16 Jan, 7 PM, Rabindra Bhavan, Hall B", time],
    ["Sat 16 Jan, 7 PM (TBC), Rabindra Bhavan", time],
    ["Sat 16 Jan, 7 PM, Rabindra Bhavan. Venue may change, check back", time],
  ])("is not sure about %j", (text, history) => expect(at(text, history)).toBe("other"));

  it.each(["24 Jan (Sat), 6 PM", "24 January 2027, Saturday, 6 PM"])("catches a wrong weekday after the date in %j", (text) => {
    expect(at(text, day)).toBe("both");
    expect(checkPage(text, day, { tz }).date.hits[0].replacement).toMatch(/24 Jan.*Sun/);
  });
  it("corrects a weekday written after the date", () => {
    expect(checkPage("16 January 2027, Saturday", day, { tz }).date.hits[0].replacement).toBe("24 January 2027, Sunday");
    expect(checkPage("16 January, Sunday 17 January", day, { tz }).date.hits[0].replacement).toBe("24 January");
  });

  it("still accuses an old time when the sentence only happens to say has or is", () => {
    expect(at("Sat 16 Jan. The 6 PM show has two acts. We open again at 7 PM", time)).toBe("both");
  });
  it("does not borrow the time of another event in the same list", () => {
    const h = [{ date: "2027-02-10", time: "18:00", place: "" }, { date: "2027-02-10", time: "19:00", place: "" }];
    expect(at("Feb 10\nEmma\n5 PM\nMar 10\nBeloved\n7 PM", h)).toBe("other");
    expect(at("Feb 10\nEmma\n7 PM\nMar 10\nBeloved\n5 PM", h)).toBe("current");
  });
  it.each(["Sat 16 Jan 7:00 AM, Rabindra Bhavan Hall A. Curtain 7:00 PM", "Sat Jan 16, 5:00–7:00 PM. Come for the finale at 7 PM"])(
    "does not let a later mention excuse a wrong time beside the date: %j",
    (text) => expect(at(text, time)).toBe("other"),
  );
  it("accepts a page that says it was postponed from the old date", () => {
    expect(at("Postponed from 16 January to 23 January, 6 PM", week)).toBe("current");
  });
  it("reads a weekday after a numeric date, with its bracket", () => {
    expect(checkPage("16/01/2027 (Sat), 6 PM", day, { tz }).date.hits[0].replacement).toBe("24/01/2027 (Sun)");
    expect(at("24/01/2027 (Sat), 6 PM", day)).toBe("both");
  });
  it("accepts a door time given beside the start time", () => {
    expect(at("Sat 16 Jan. Doors 6:15 PM, show starts 7 PM", time)).toBe("current");
  });

  it("does not take a morning hour for an evening one on a page that uses the 24-hour clock", () => {
    const h = [{ ...B, time: "20:00", place: "" }, { ...B, time: "21:00", place: "" }];
    expect(at("16.01.2027\n9:00 Breakfast\n14:00 Tour", h)).toBe("other");
  });
  it("reads American zone names", () => {
    const h = [{ ...B, time: "09:00", place: "" }, { ...B, time: "10:30", place: "" }];
    expect(at("Sat 16 Jan, 10:30 AM ET", h, "America/Los_Angeles")).toBe("other");
    expect(at("Sat 16 Jan, 1:30 PM ET", h, "America/Los_Angeles")).toBe("current");
  });
  it("knows that the date can differ in another zone", () => {
    const h = [{ date: "2027-01-16", time: "03:00", place: "" }, { date: "2027-01-17", time: "03:00", place: "" }];
    expect(at("Sat 16 Jan 9:30 PM GMT", h)).toBe("current");
    expect(checkPage("Fri 15 Jan 9:30 PM GMT", h, { tz }).date).toMatchObject({ verdict: "stale", hits: [{ replacement: "Sat 16 Jan" }] });
  });

  it.each<[string, Facts[]]>([
    ["Sat 16 Jan. Time changed: 6 PM to 7 PM", time],
    ["Sat 16 Jan. New time 7 PM (earlier 6 PM)", time],
    ["Sat 16 Jan. Old: 6 PM. New: 7 PM", time],
    ["Sat 16 Jan. The 6 PM show is now at 7 PM", time],
    ["The show on 16 January has been moved to 23 January, 6 PM", week],
    ["Rescheduled: 16 January to 23 January, 6 PM", week],
    ["It was earlier scheduled on 16 January, will be held on 23 January at 6 PM", week],
    ["Sat 23 Jan, 6 PM. Tickets bought for 16 January remain valid", week],
    ["Sat 23 Jan, 6 PM. Early bird pricing ends January 16", week],
    ["Sat 16 Jan, 6 PM, Gandhi Bhavan Auditorium. (Earlier venue Rabindra Bhavan is unavailable.)", place],
    ["Sat 16 Jan, 6 PM, Gandhi Bhavan Auditorium. Rabindra Bhavan is closed for repairs", place],
    ["Sat 16 Jan, 6 PM, Gandhi Bhavan Auditorium. Afterwards drinks at Rabindra Bhavan", place],
  ])("accepts an honest page: %j", (text, history) => expect(at(text, history)).toBe("current"));

  it("does not take an ordinary word for a one-word place", () => {
    const h = [{ ...B, place: "Library" }, { ...B, place: "Central Library" }];
    expect(at("Sat 16 Jan, 6 PM, Central Library. The library cafe opens at 5", h)).toBe("current");
    expect(at("Sat 16 Jan, 6 PM, Library", h)).toBe("stale");
  });

  it.each<[string, string, string, string | null]>([
    ["11:00 - 13:00", "11:00", "14:00", null],
    ["12:00–17:00", "12:00", "13:30", "13:30"],
    ["6:00 PM - 8:00 PM", "18:00", "20:30", null],
    ["1800 to 2030 hrs", "18:00", "19:00", "1900"],
    ["Doors 6:00", "18:00", "11:00", "11:00 AM"],
  ])("rewrites %j from %s to %s as %j", (text, from, to, fix) => {
    const r = checkPage(text, [{ ...B, time: from }, { ...B, time: to }], { tz }).time;
    expect(r.verdict).toBe("stale");
    expect(r.hits[0].replacement).toBe(fix);
  });
  it("does not write a new place in front of the old street", () => {
    const h = [{ ...B, place: "The Crown" }, { ...B, place: "The Railway Arms, 3 Station Road" }];
    expect(checkPage("The Crown, Mill Lane", h, { tz }).place.hits[0]).toMatchObject({ status: "old", replacement: null });
  });
});
