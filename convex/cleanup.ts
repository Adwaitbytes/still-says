import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { forgetBoardLimits } from "./limits";

const ROWS_PER_TABLE = 100;

/** Deletes one board that nobody has touched since it expired, then starts again for the next. */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const board = await ctx.db.query("boards").withIndex("by_expiresAt", (q) => q.lt("expiresAt", Date.now())).first();
    if (board === null) return null;
    const boardId = board._id;
    const revisions = await ctx.db.query("revisions").withIndex("by_boardId_and_rev", (q) => q.eq("boardId", boardId)).take(ROWS_PER_TABLE);
    const pages = await ctx.db.query("pages").withIndex("by_boardId", (q) => q.eq("boardId", boardId)).take(ROWS_PER_TABLE);
    const events = await ctx.db.query("events").withIndex("by_boardId", (q) => q.eq("boardId", boardId)).take(ROWS_PER_TABLE);
    const keys = await ctx.db.query("boardKeys").withIndex("by_boardId", (q) => q.eq("boardId", boardId)).take(ROWS_PER_TABLE);
    for (const row of revisions) await ctx.db.delete("revisions", row._id);
    for (const row of pages) await ctx.db.delete("pages", row._id);
    for (const row of events) await ctx.db.delete("events", row._id);
    for (const row of keys) await ctx.db.delete("boardKeys", row._id);
    if ([revisions, pages, events, keys].every((rows) => rows.length < ROWS_PER_TABLE)) {
      await forgetBoardLimits(ctx, boardId);
      await ctx.db.delete("boards", boardId);
    }
    await ctx.scheduler.runAfter(0, internal.cleanup.sweep, {});
    return null;
  },
});
