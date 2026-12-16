import { ConvexError } from "convex/values";
import { isRealDate, isZone, parseDate } from "../shared/clock";
import { checkPage, worst, type Facts, type PageCheck, type PageVerdict as CheckVerdict } from "../shared/facts";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { sha256 } from "./sha256";

const DAY = 86_400_000;
export const SAMPLE_LIFE = 2 * DAY;
export const BOARD_LIFE = 45 * DAY;
export const PAGES_MAX = 12;
export const REVISIONS_KEPT = 20;
const EVENTS_KEPT = 50;

export const isKey = (key: string) => key.length >= 24 && key.length <= 100;

export async function holdsKey(ctx: QueryCtx, boardId: Id<"boards">, key: string | undefined): Promise<boolean> {
  if (key === undefined || !isKey(key)) return false;
  const keyHash = await sha256(key);
  const row = await ctx.db.query("boardKeys").withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash)).unique();
  return row?.boardId === boardId;
}

/** Loads a board for a change, or refuses. Every public mutation goes through here. */
export async function requireBoard(ctx: MutationCtx, boardId: Id<"boards">, key: string): Promise<Doc<"boards">> {
  const board = await ctx.db.get("boards", boardId);
  if (board === null) throw new ConvexError("This board no longer exists.");
  if (!(await holdsKey(ctx, boardId, key))) throw new ConvexError("You need the organiser link to change this board.");
  const expiresAt = Date.now() + (board.isSample ? SAMPLE_LIFE : BOARD_LIFE);
  if (expiresAt - board.expiresAt > DAY / 4) await ctx.db.patch("boards", boardId, { expiresAt });
  return board;
}

export async function requirePage(ctx: MutationCtx, pageId: Id<"pages">, key: string) {
  const page = await ctx.db.get("pages", pageId);
  if (page === null) throw new ConvexError("This page was removed.");
  return { page, board: await requireBoard(ctx, page.boardId, key) };
}

export function cleanFacts(facts: Facts): Facts {
  const { year, month, day } = /^\d{4}-\d{2}-\d{2}$/.test(facts.date) ? parseDate(facts.date) : { year: 0, month: 0, day: 0 };
  if (year < 2000 || year > 2100 || !isRealDate(year, month, day)) throw new ConvexError("That date does not exist.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(facts.time)) throw new ConvexError("That start time is not valid.");
  const place = facts.place.trim().replace(/\s+/g, " ");
  if (place.length > 120) throw new ConvexError("Keep the place under 120 characters.");
  return { date: facts.date, time: facts.time, place };
}

export function cleanName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean === "" || clean.length > 80) throw new ConvexError("Give the event a name under 80 characters.");
  return clean;
}

export function cleanZone(tz: string): string {
  if (!isZone(tz)) throw new ConvexError("That time zone is not known.");
  return tz;
}

/** Oldest first, so the last entry is what is true now. */
export async function historyOf(ctx: QueryCtx, boardId: Id<"boards">) {
  const rows = await ctx.db
    .query("revisions")
    .withIndex("by_boardId_and_rev", (q) => q.eq("boardId", boardId))
    .order("desc")
    .take(REVISIONS_KEPT);
  return rows.reverse();
}

export type PageVerdict = CheckVerdict | "unread";

/** Verdicts are always worked out from the words and the facts. None is stored, so none can go stale. */
export function verdictOf(page: Doc<"pages">, history: Facts[], tz: string): { verdict: PageVerdict; check: PageCheck | null } {
  if (page.text === undefined) return { verdict: "unread", check: null };
  const check = checkPage(page.text, history, { tz, dismissed: page.ruledOut });
  const verdict = worst(check, history);
  // The part we did not read could say anything, so "right" and "does not say" would be guesses.
  return { verdict: page.cut && (verdict === "current" || verdict === "silent") ? "other" : verdict, check };
}

export async function pagesOf(ctx: QueryCtx, boardId: Id<"boards">) {
  return await ctx.db.query("pages").withIndex("by_boardId", (q) => q.eq("boardId", boardId)).take(PAGES_MAX);
}

export async function record(ctx: MutationCtx, boardId: Id<"boards">, tone: Doc<"events">["tone"], text: string) {
  await ctx.db.insert("events", { boardId, tone, text, at: Date.now() });
  const extra = await ctx.db.query("events").withIndex("by_boardId", (q) => q.eq("boardId", boardId)).order("desc").take(EVENTS_KEPT + 1);
  if (extra.length > EVENTS_KEPT) await ctx.db.delete("events", extra[EVENTS_KEPT]._id);
}

/** Adds a version of the facts and drops the one that has fallen out of the checked history. */
export async function addRevision(ctx: MutationCtx, boardId: Id<"boards">, rev: number, facts: Facts) {
  await ctx.db.insert("revisions", { boardId, rev, facts, at: Date.now() });
  const old = await ctx.db
    .query("revisions")
    .withIndex("by_boardId_and_rev", (q) => q.eq("boardId", boardId).lte("rev", rev - REVISIONS_KEPT))
    .first();
  if (old) await ctx.db.delete("revisions", old._id);
}
