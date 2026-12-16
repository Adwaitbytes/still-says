/**
 * Runs the checker on real published listings.
 *   npm run eval
 * 1. Does a public directory agree with each event's own page?
 * 2. If each event moved by 90 minutes and a day, would the directory's line be caught, and is the
 *    suggested wording right? The moved event is simulated; the directory text is real.
 */
import { readFileSync } from "node:fs";
import { addDays, fromMinutes, toMinutes } from "../shared/clock";
import { checkPage, type Facts } from "../shared/facts";

type Pair = { city: string; directorySays: string; eventPageSays: string; eventPage: string };
const { pairs, capturedOn } = JSON.parse(readFileSync("eval/meetups-fall-2026.json", "utf8")) as {
  pairs: Pair[];
  capturedOn: string;
};
const tz = "UTC";

const conflicts: Pair[] = [];
let caught = 0;
let rewritten = 0;
let ctrlF = 0;
for (const pair of pairs) {
  const [date, time] = pair.eventPageSays.split(" ");
  const truth: Facts = { date, time, place: "" };
  const now = checkPage(pair.directorySays, [truth], { tz });
  if (now.date.verdict !== "current" || now.time.verdict !== "current") {
    conflicts.push(pair);
    continue;
  }
  const moved: Facts = { date: addDays(date, 1), time: fromMinutes(toMinutes(time) + 90), place: "" };
  const after = checkPage(pair.directorySays, [truth, moved], { tz });
  if (after.date.verdict === "stale" && after.time.verdict === "stale") caught++;
  const fixed = [after.date.hits[0], after.time.hits[0]]
    .filter((h) => h?.replacement)
    .sort((a, b) => b.start - a.start)
    .reduce((line, h) => line.slice(0, h.start) + h.replacement + line.slice(h.end), pair.directorySays);
  const recheck = checkPage(fixed, [truth, moved], { tz });
  if (recheck.date.verdict === "current" && recheck.time.verdict === "current") rewritten++;
  const h = Number(time.slice(0, 2));
  if (pair.directorySays.includes(`${h % 12 || 12}:${time.slice(3)} ${h < 12 ? "AM" : "PM"}`)) ctrlF++;
}
console.log(`Listings captured ${capturedOn}: ${pairs.length}`);
console.log(`Directory and event page disagree: ${conflicts.length}`);
for (const c of conflicts) console.log(`  ${c.city}: directory "${c.directorySays}", page ${c.eventPageSays}\n    ${c.eventPage}`);
const agreeing = pairs.length - conflicts.length;
console.log(`Simulated move on the ${agreeing} that agree: ${caught} caught, ${rewritten} rewritten correctly`);
console.log(`Plain search for the old time on the same lines: ${ctrlF} found`);
