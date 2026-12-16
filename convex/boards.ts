import { ConvexError, v } from "convex/values";
import { formatDate, formatTime } from "../shared/clock";
import type { Facts } from "../shared/facts";
import { SAMPLE_NAME, SAMPLE_TZ, sampleFacts, samplePages } from "../shared/sample";
import { hostOf } from "../shared/source";
import { internal } from "./_generated/api";
import { env, mutation, query, type MutationCtx } from "./_generated/server";
import { addressOf, limits, spendEdit } from "./limits";
import {
  BOARD_LIFE, SAMPLE_LIFE, cleanFacts, cleanName, cleanZone, addRevision, historyOf, holdsKey, isKey, pagesOf, record, requireBoard, verdictOf,
} from "./model";
import { factsFields } from "./schema";
import { sha256 } from "./sha256";

const RECHECK_AFTER = 10 * 60_000;

async function insertBoard(ctx: MutationCtx, key: string, board: { name: string; tz: string; facts: Facts; isSample: boolean }) {
  if (!isKey(key)) throw new ConvexError("That organiser link is not complete.");
  const keyHash = await sha256(key);
  // The key doubles as the request's identity: a double click or a retry gets the same board back.
  const existing = await ctx.db.query("boardKeys").withIndex("by_keyHash", (q) => q.eq("keyHash", keyHash)).unique();
  if (existing) return { status: "ok" as const, boardId: existing.boardId, isNew: false };
  const address = await addressOf(ctx);
  if (address && !(await limits.limit(ctx, "newBoardsPerAddress", { key: address })).ok) return { status: "busy" as const };
  if (!(await limits.limit(ctx, "newBoards")).ok) return { status: "busy" as const };
  const now = Date.now();
  const boardId = await ctx.db.insert("boards", {
    ...board, rev: 1, pageCount: 0, expiresAt: now + (board.isSample ? SAMPLE_LIFE : BOARD_LIFE),
  });
  await ctx.db.insert("boardKeys", { boardId, keyHash });
  await addRevision(ctx, boardId, 1, board.facts);
  return { status: "ok" as const, boardId, isNew: true };
}

const created = v.union(v.object({ status: v.literal("ok"), boardId: v.id("boards") }), v.object({ status: v.literal("busy") }));

export const create = mutation({
  args: { key: v.string(), name: v.string(), tz: v.string(), facts: v.object(factsFields) },
  returns: created,
  handler: async (ctx, { key, name, tz, facts }) => {
    const board = { name: cleanName(name), tz: cleanZone(tz), facts: cleanFacts(facts), isSample: false };
    const made = await insertBoard(ctx, key, board);
    return made.status === "ok" ? { status: made.status, boardId: made.boardId } : made;
  },
});

export const createSample = mutation({
  args: { key: v.string() },
  returns: created,
  handler: async (ctx, { key }) => {
    const now = Date.now();
    const facts = sampleFacts(new Date(now).toISOString().slice(0, 10));
    const made = await insertBoard(ctx, key, { name: SAMPLE_NAME, tz: SAMPLE_TZ, facts, isSample: true });
    if (made.status !== "ok") return made;
    if (made.isNew) {
      const pages = samplePages(facts);
      for (const { label, body } of pages) {
        await ctx.db.insert("pages", {
          boardId: made.boardId, label, kind: "sample", sampleBody: body, text: body,
          readAt: now, readVia: "sample", lastTicket: 1, shownTicket: 1, ruledOut: [],
        });
      }
      await ctx.db.patch("boards", made.boardId, { pageCount: pages.length });
    }
    return { status: made.status, boardId: made.boardId };
  },
});

export const changeFacts = mutation({
  args: { boardId: v.id("boards"), key: v.string(), expectedRev: v.number(), facts: v.object(factsFields) },
  returns: v.object({ status: v.union(v.literal("ok"), v.literal("same"), v.literal("conflict")), rev: v.number() }),
  handler: async (ctx, args) => {
    const board = await requireBoard(ctx, args.boardId, args.key);
    const facts = cleanFacts(args.facts);
    const was = board.facts;
    if (facts.date === was.date && facts.time === was.time && facts.place === was.place) return { status: "same" as const, rev: board.rev };
    if (args.expectedRev !== board.rev) return { status: "conflict" as const, rev: board.rev };
    await spendEdit(ctx, board._id);
    const rev = board.rev + 1;
    await ctx.db.patch("boards", board._id, { facts, rev });
    await addRevision(ctx, board._id, rev, facts);
    const changes = [
      facts.date !== was.date && `date moved from ${formatDate(was.date)} to ${formatDate(facts.date)}`,
      facts.time !== was.time && `start moved from ${formatTime(was.time)} to ${formatTime(facts.time)}`,
      facts.place !== was.place && `place changed from ${was.place || "nowhere yet"} to ${facts.place || "nowhere yet"}`,
    ].filter((c) => c !== false);
    const text = changes.join(", and the ");
    await record(ctx, board._id, "changed", `The ${text}.`);
    if (!board.isSample) await ctx.scheduler.runAfter(RECHECK_AFTER, internal.pages.recheck, { boardId: board._id, rev, round: 0 });
    return { status: "ok" as const, rev };
  },
});

/** The whole board, live. Anyone with the link can look; `canEdit` is true only for the organiser key. */
export const get = query({
  args: { boardId: v.string(), key: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const boardId = ctx.db.normalizeId("boards", args.boardId);
    const board = boardId && (await ctx.db.get("boards", boardId));
    if (!board) return null;
    const history = await historyOf(ctx, board._id);
    const facts = history.map((h) => h.facts);
    const pages = await pagesOf(ctx, board._id);
    const events = await ctx.db.query("events").withIndex("by_boardId", (q) => q.eq("boardId", board._id)).order("desc").take(12);
    return {
      _id: board._id,
      name: board.name,
      tz: board.tz,
      facts: board.facts,
      rev: board.rev,
      isSample: board.isSample,
      original: history[0].facts,
      previous: history.length > 1 ? history[history.length - 2].facts : null,
      changedAt: history.length > 1 ? history[history.length - 1].at : null,
      canEdit: await holdsKey(ctx, board._id, args.key),
      canReadLinks: env.FIRECRAWL_API_KEY !== undefined,
      pages: pages.map((page) => ({
        _id: page._id,
        label: page.label,
        kind: page.kind,
        url: page.url ?? null,
        host: page.url ? hostOf(page.url) : null,
        readAt: page.readAt ?? null,
        readVia: page.readVia ?? null,
        /** A read that started long ago was lost. The screen stops waiting for it. */
        readingSince: page.reading?.startedAt ?? null,
        cut: page.cut ?? false,
        /** Only practice pages can know this without being read. */
        hasUnseenEdit: page.kind === "sample" && page.sampleBody !== page.text,
        problem: page.problem ?? null,
        claimedBy: page.claimedBy ?? null,
        ruledOutCount: page.ruledOut.length,
        ...verdictOf(page, facts, board.tz),
      })),
      events: events.map(({ _id, text, tone, at }) => ({ _id, text, tone, at })),
    };
  },
});
