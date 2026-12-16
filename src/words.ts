import type { FunctionReturnType } from "convex/server";
import type { api } from "../convex/_generated/api";
import { formatDate, formatTime } from "../shared/clock";
import { KINDS, type Facts, type Hit, type Kind } from "../shared/facts";

export type Board = NonNullable<FunctionReturnType<typeof api.boards.get>>;
export type Page = Board["pages"][number];

export const isBad = (page: Page) => page.verdict === "stale" || page.verdict === "both";
export const needsALook = (page: Page) => page.verdict === "other" || page.verdict === "unread";

export function say(kind: Kind, facts: Facts): string {
  // The year is left out only when nobody could doubt it.
  if (kind === "date") return formatDate(facts.date).replace(` ${new Date().getFullYear()}`, "");
  return kind === "time" ? formatTime(facts.time) : facts.place || "no place";
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 page ${one}` : `${n} pages ${many}`);

/** The one sentence the screen is for. */
export function headline(board: Board): string {
  const { pages, previous, facts } = board;
  if (board.isSample && board.rev === 1) return "Change the time. See which pages still say the old one.";
  if (pages.length === 0) return "Which pages mention this event?";
  const bad = pages.filter(isBad).length;
  const changed = previous ? KINDS.filter((k) => previous[k] !== facts[k]) : [];
  const old = previous && changed.length === 1 ? say(changed[0], previous) : null;
  if (bad > 0) return old ? `${plural(bad, "still says", "still say")} ${old}` : plural(bad, "is out of date", "are out of date");
  const unsure = pages.filter(needsALook).length;
  if (unsure > 0) return plural(unsure, "needs a look", "need a look");
  const ignored = pages.filter((p) => p.verdict === "ignored").length;
  if (ignored > 0) return `${plural(ignored, "was", "were")} ignored by hand`;
  if (old) return `Nothing still says ${old}`;
  const right = pages.filter((p) => p.verdict === "current").length;
  if (right === 0) return "No page gives a date, time or place";
  return right === pages.length ? "Every page agrees" : "No page disagrees";
}

export function subline(board: Board): string {
  const count = (test: (p: Page) => boolean) => board.pages.filter(test).length;
  const silent = count((p) => p.verdict === "silent");
  const parts = [
    [count((p) => p.verdict === "current"), "right"],
    [silent, silent === 1 ? "does not say" : "do not say"],
    [count((p) => p.verdict === "other"), "not sure"],
    [count((p) => p.verdict === "unread"), "not read"],
    [count((p) => p.verdict === "ignored"), "ignored"],
  ] as const;
  return parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(", ");
}

export type MarkedLine = { line: string; marks: (Hit & { kind: Kind })[] };

/** Only these get a correction. The rest are questions for a person. */
export const isCertain = (hit: Hit) => hit.status === "old" || hit.status === "weekday";

/** Gathers everything wrong with a sentence into one corrected sentence. */
export function linesToFix(page: Page): MarkedLine[] {
  if (!page.check) return [];
  const lines = new Map<string, MarkedLine>();
  for (const kind of KINDS) {
    const { verdict, hits } = page.check[kind];
    // When something contradicts a right answer, show that and not every other time on the page.
    const doubts = hits.some((h) => h.status === "claim" || h.status === "calledOff") ? ["claim", "calledOff"] : ["other"];
    for (const hit of hits) {
      const wrong = isCertain(hit) || (verdict === "other" && doubts.includes(hit.status));
      if (!wrong) continue;
      const entry = lines.get(hit.line) ?? { line: hit.line, marks: [] };
      entry.marks.push({ ...hit, kind });
      lines.set(hit.line, entry);
    }
  }
  for (const entry of lines.values()) entry.marks.sort((a, b) => a.start - b.start);
  return [...lines.values()];
}

function corrected({ line, marks }: MarkedLine): string {
  return [...marks].reverse().reduce((text, m) => (m.replacement === null || !isCertain(m) ? text : text.slice(0, m.start) + m.replacement + text.slice(m.end)), line);
}

/** The corrected sentence, followed by the new fact wherever it could not be written in safely. */
export function correction(line: MarkedLine, facts: Facts): string {
  const missing = line.marks.filter((m) => isCertain(m) && m.replacement === null).map((m) => say(m.kind, facts));
  return missing.length === 0 ? corrected(line) : `${corrected(line)} (now ${[...new Set(missing)].join(", ")})`;
}

/** A message an organiser can send to whoever runs each page. */
export function fixList(board: Board): string {
  const { facts } = board;
  const blocks = board.pages.filter(isBad).map((page) => {
    const lines = linesToFix(page).map((l) => `  Says: ${l.line}\n  Should say: ${correction(l, facts)}`);
    return `${page.label}${page.url ? ` (${page.url})` : ""}\n${lines.join("\n")}`;
  });
  return [`${board.name}: ${formatDate(facts.date)}, ${formatTime(facts.time)}${facts.place ? `, ${facts.place}` : ""}`, ...blocks].join("\n\n");
}

export function ago(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

export function errorText(error: unknown): string {
  if (error && typeof error === "object" && "data" in error) {
    const { data } = error;
    if (typeof data === "string") return data;
    if (data && typeof data === "object" && "kind" in data && data.kind === "RateLimited") return "Too many changes at once. Wait a minute and try again.";
  }
  return "That did not go through. Check your connection and try again.";
}

/** Breaks a title into lines of similar length so each can be set large. A comma is the natural break. */
export function breakLines(text: string, target = 13): string[] {
  if (text.length <= target) return [text];
  const comma = text.indexOf(", ");
  if (comma > 0) return [...breakLines(text.slice(0, comma), target), ...breakLines(text.slice(comma + 2), target)];
  const words = text.split(/\s+/);
  const goal = text.length / Math.ceil(text.length / target);
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    const joined = `${last} ${word}`.length;
    if (last !== undefined && Math.abs(joined - goal) <= Math.abs(last.length - goal)) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
