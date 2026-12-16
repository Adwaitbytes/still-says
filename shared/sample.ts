import { addDays, MONTHS, WEEKDAYS, parseDate, weekdayOf } from "./clock";
import type { Facts } from "./facts";

export const SAMPLE_NAME = "Lakeside Synth Night";
export const SAMPLE_TZ = "Asia/Kolkata";

/** A fictional event on the first Saturday at least three days away, so the practice board never looks old. */
export function sampleFacts(today: string): Facts {
  let date = addDays(today, 3);
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return { date, time: "18:30", place: "Kiln House, Studio 2" };
}

/** Six ways real pages write the same facts, including two that never state them outright. */
export function samplePages({ date }: Facts): { label: string; body: string }[] {
  const { day, month, year } = parseDate(date);
  const weekday = WEEKDAYS[weekdayOf(date)];
  const monthName = MONTHS[month - 1];
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  return [
    {
      label: "Ticket page",
      body: `${SAMPLE_NAME}\n${weekday}, ${day} ${monthName} ${year}\n6:30 PM – 9:30 PM\nKiln House, Studio 2\nTickets are free. Bring headphones.`,
    },
    {
      label: "City events calendar",
      body: `${weekday.slice(0, 3)}, ${monthName.slice(0, 3)} ${day}: ${SAMPLE_NAME}\nStarts 18:30 hrs\nVenue: KILN HOUSE (Studio 2)\nEntry free with registration`,
    },
    {
      label: "Livestream page",
      body: `${SAMPLE_NAME}, live from the lake\nThe stream opens at 13:00 UTC on ${monthName} ${day}${suffix}.\nChat is open to everyone.`,
    },
    {
      label: "Performer's newsletter",
      body: `I'm playing three new patches at ${SAMPLE_NAME} this month.\nCome and say hello. I will be the one under the cables.`,
    },
    {
      label: "Volunteer message",
      body: `Team, report by 5 pm for cable check.\nDoors 6.30pm sharp on ${day} ${monthName.slice(0, 3)}, Kiln House Studio 2.\nCarry ID.`,
    },
    {
      label: "Venue noticeboard",
      body: `This week at Kiln House\nStudio 1: Pottery, 4:00 PM\nStudio 2: ${SAMPLE_NAME}, ${day}/${month}/${year}, doors at 6:30`,
    },
  ];
}
