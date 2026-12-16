import { v } from "convex/values";
import { hostOf, parseSource, READ_LOST_AFTER, TEXT_MAX } from "../shared/source";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { addressOf, limits, spendEdit } from "./limits";
import { historyOf, PAGES_MAX, pagesOf, record, requirePage, requireBoard, verdictOf, type PageVerdict } from "./model";

const KEPT_TEXT = 40_000;
const RECHECK_GAPS = [60 * 60_000, 6 * 60 * 60_000, 24 * 60 * 60_000];

const isBad = (verdict: PageVerdict) => verdict === "stale" || verdict === "both";

export const add = mutation({
  args: { boardId: v.id("boards"), key: v.string(), label: v.string(), source: v.string() },
  returns: v.union(
    v.object({ status: v.literal("ok"), pageId: v.id("pages") }),
    v.object({ status: v.literal("invalid"), why: v.string() }),
  ),
  handler: async (ctx, args) => {
    const board = await requireBoard(ctx, args.boardId, args.key);
    const source = parseSource(args.source);
    if (source.kind === "invalid") return { status: "invalid" as const, why: source.why };
    if (board.pageCount >= PAGES_MAX) return { status: "invalid" as const, why: `A board holds ${PAGES_MAX} pages. Remove one first.` };
    await spendEdit(ctx, board._id);
    const siblings = await pagesOf(ctx, board._id);
    if (source.kind === "url" && siblings.some((p) => p.url === source.url)) {
      return { status: "invalid" as const, why: "That page is already on the board." };
    }
    const label = args.label.trim().slice(0, 60) || (source.kind === "url" ? hostOf(source.url) : "Pasted message");
    const base = { boardId: board._id, label, ruledOut: [], lastTicket: 0, shownTicket: 0 };
    const pageId =
      source.kind === "url"
        ? await ctx.db.insert("pages", { ...base, kind: "url", url: source.url })
        : await ctx.db.insert("pages", { ...base, kind: "text", text: source.text, readAt: Date.now(), readVia: "pasted" });
    await ctx.db.patch("boards", board._id, { pageCount: board.pageCount + 1 });
    if (source.kind === "url") await startRead(ctx, (await ctx.db.get("pages", pageId))!, await addressOf(ctx));
    return { status: "ok" as const, pageId };
  },
});

export const remove = mutation({
  args: { pageId: v.id("pages"), key: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page, board } = await requirePage(ctx, args.pageId, args.key);
    await spendEdit(ctx, board._id);
    await ctx.db.delete("pages", page._id);
    await ctx.db.patch("boards", board._id, { pageCount: board.pageCount - 1 });
    return null;
  },
});

type Started = "started" | "already" | "limited";

/** Numbers the read and hands it to the reader. Only one read per page is in flight. */
async function startRead(ctx: MutationCtx, page: Doc<"pages">, address: string | null): Promise<Started> {
  const now = Date.now();
  if (page.reading && now - page.reading.startedAt < READ_LOST_AFTER) return "already";
  const budgets = [
    { name: "readsPerBoard" as const, key: page.boardId as string },
    ...(address ? [{ name: "readsPerAddress" as const, key: address }] : []),
    { name: "readsForEveryone" as const, key: undefined },
  ];
  for (const { name, key } of budgets) {
    if (!(await limits.check(ctx, name, { key })).ok) {
      await ctx.db.patch("pages", page._id, { problem: "Live reads are used up for now. Paste the page's words, or try again tomorrow." });
      return "limited";
    }
  }
  for (const { name, key } of budgets) await limits.limit(ctx, name, { key });
  const ticket = page.lastTicket + 1;
  await ctx.db.patch("pages", page._id, { lastTicket: ticket, reading: { ticket, startedAt: now }, problem: undefined });
  await ctx.scheduler.runAfter(0, internal.reader.read, { pageId: page._id, ticket, url: page.url! });
  return "started";
}

export const read = mutation({
  args: { pageId: v.id("pages"), key: v.string() },
  returns: v.object({ status: v.union(v.literal("started"), v.literal("already"), v.literal("limited"), v.literal("done"), v.literal("pasted")) }),
  handler: async (ctx, args) => {
    const { page } = await requirePage(ctx, args.pageId, args.key);
    if (page.kind === "text") return { status: "pasted" as const };
    if (page.kind === "sample") {
      await spendEdit(ctx, page.boardId);
      const ticket = page.lastTicket + 1;
      await ctx.db.patch("pages", page._id, { lastTicket: ticket });
      await accept(ctx, page, ticket, { text: page.sampleBody ?? "", cut: false }, "sample");
      return { status: "done" as const };
    }
    return { status: await startRead(ctx, page, await addressOf(ctx)) };
  },
});

/** Takes in what a read saw, and writes down what changed because of it. */
async function accept(ctx: MutationCtx, page: Doc<"pages">, ticket: number, seen: { text: string; cut: boolean }, readVia: NonNullable<Doc<"pages">["readVia"]>) {
  if (ticket <= page.shownTicket) return;
  const board = await ctx.db.get("boards", page.boardId);
  if (board === null) return;
  const history = (await historyOf(ctx, board._id)).map((h) => h.facts);
  const before = verdictOf(page, history, board.tz).verdict;
  const next = { text: seen.text.slice(0, KEPT_TEXT), cut: seen.cut || seen.text.length > KEPT_TEXT, readAt: Date.now(), readVia, shownTicket: ticket, problem: undefined };
  const after = verdictOf({ ...page, ...next }, history, board.tz).verdict;
  const cleared = isBad(before) && !isBad(after);
  await ctx.db.patch("pages", page._id, {
    ...next,
    reading: page.reading && page.reading.ticket > ticket ? page.reading : undefined,
    claimedBy: cleared ? undefined : page.claimedBy,
  });
  if (cleared && after === "current") await record(ctx, board._id, "cleared", `${page.label} now says the right thing.`);
  else if (cleared) await record(ctx, board._id, "note", `${page.label} no longer says the old thing. Check what it says instead.`);
  else if (!isBad(before) && isBad(after)) await record(ctx, board._id, "wrong", `${page.label} says something out of date.`);
}

export const finishRead = internalMutation({
  args: { pageId: v.id("pages"), ticket: v.number(), text: v.string(), cut: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { pageId, ticket, text, cut }) => {
    const page = await ctx.db.get("pages", pageId);
    if (page) await accept(ctx, page, ticket, { text, cut }, "firecrawl");
    return null;
  },
});

export const failRead = internalMutation({
  args: { pageId: v.id("pages"), ticket: v.number(), problem: v.string() },
  returns: v.null(),
  handler: async (ctx, { pageId, ticket, problem }) => {
    const page = await ctx.db.get("pages", pageId);
    if (page?.reading?.ticket === ticket) await ctx.db.patch("pages", pageId, { reading: undefined, problem });
    return null;
  },
});

/** The way out when a page cannot be read by machine: paste what it says. It stays marked as pasted. */
export const paste = mutation({
  args: { pageId: v.id("pages"), key: v.string(), text: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page } = await requirePage(ctx, args.pageId, args.key);
    const text = args.text.trim().slice(0, TEXT_MAX);
    if (text === "" || page.kind === "sample") return null;
    await spendEdit(ctx, page.boardId);
    const ticket = page.lastTicket + 1;
    await ctx.db.patch("pages", page._id, { lastTicket: ticket });
    await accept(ctx, page, ticket, { text, cut: false }, "pasted");
    return null;
  },
});

export const claim = mutation({
  args: { pageId: v.id("pages"), key: v.string(), name: v.union(v.string(), v.null()) },
  returns: v.union(v.object({ status: v.literal("ok") }), v.object({ status: v.literal("taken"), by: v.string() })),
  handler: async (ctx, args) => {
    const { page } = await requirePage(ctx, args.pageId, args.key);
    const name = args.name?.trim().slice(0, 40) || undefined;
    if (name && page.claimedBy && page.claimedBy !== name) return { status: "taken" as const, by: page.claimedBy };
    await spendEdit(ctx, page.boardId);
    await ctx.db.patch("pages", page._id, { claimedBy: name });
    return { status: "ok" as const };
  },
});

/** "That sentence is about something else." It holds until the sentence itself changes. */
export const rule = mutation({
  args: { pageId: v.id("pages"), key: v.string(), hitKey: v.string(), out: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page } = await requirePage(ctx, args.pageId, args.key);
    await spendEdit(ctx, page.boardId);
    const rest = page.ruledOut.filter((k) => k !== args.hitKey);
    const ruledOut = args.out ? [...rest, args.hitKey.slice(0, 40)].slice(-50) : rest;
    await ctx.db.patch("pages", page._id, { ruledOut });
    return null;
  },
});

export const resetRulings = mutation({
  args: { pageId: v.id("pages"), key: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page } = await requirePage(ctx, args.pageId, args.key);
    await spendEdit(ctx, page.boardId);
    await ctx.db.patch("pages", page._id, { ruledOut: [] });
    return null;
  },
});

/** A practice page as its visitors see it. */
export const practice = query({
  args: { pageId: v.string() },
  returns: v.union(v.null(), v.object({ _id: v.id("pages"), label: v.string(), body: v.string() })),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("pages", args.pageId);
    const page = id && (await ctx.db.get("pages", id));
    if (!page || page.kind !== "sample") return null;
    return { _id: page._id, label: page.label, body: page.sampleBody ?? "" };
  },
});

export const editPractice = mutation({
  args: { pageId: v.id("pages"), key: v.string(), body: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { page } = await requirePage(ctx, args.pageId, args.key);
    if (page.kind !== "sample") return null;
    await spendEdit(ctx, page.boardId);
    await ctx.db.patch("pages", page._id, { sampleBody: args.body.slice(0, 2_000) });
    return null;
  },
});

/** After a change, looks again at the pages that are still wrong: at 10 minutes, then 1, 6 and 24 hours apart. */
export const recheck = internalMutation({
  args: { boardId: v.id("boards"), rev: v.number(), round: v.number() },
  returns: v.null(),
  handler: async (ctx, { boardId, rev, round }) => {
    const board = await ctx.db.get("boards", boardId);
    if (board === null || board.rev !== rev) return null;
    const history = (await historyOf(ctx, boardId)).map((h) => h.facts);
    const pending: Id<"pages">[] = [];
    for (const page of await pagesOf(ctx, boardId)) {
      if (page.kind !== "url") continue;
      const { verdict } = verdictOf(page, history, board.tz);
      if (!isBad(verdict) && verdict !== "unread") continue;
      pending.push(page._id);
      await startRead(ctx, page, null);
    }
    if (pending.length > 0 && round < RECHECK_GAPS.length) {
      await ctx.scheduler.runAfter(RECHECK_GAPS[round], internal.pages.recheck, { boardId, rev, round: round + 1 });
    }
    return null;
  },
});
