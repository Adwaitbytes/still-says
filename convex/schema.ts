import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const factsFields = { date: v.string(), time: v.string(), place: v.string() };

export default defineSchema({
  /** One event. `facts` is what is true now; `rev` counts how often it has changed. */
  boards: defineTable({
    name: v.string(),
    tz: v.string(),
    facts: v.object(factsFields),
    rev: v.number(),
    isSample: v.boolean(),
    pageCount: v.number(),
    expiresAt: v.number(),
  }).index("by_expiresAt", ["expiresAt"]),

  /** Only the hash is stored. Kept apart so no public query can return it with a board. */
  boardKeys: defineTable({ boardId: v.id("boards"), keyHash: v.string() })
    .index("by_keyHash", ["keyHash"])
    .index("by_boardId", ["boardId"]),

  /** Every version of the facts. A page is stale because it matches one of the earlier rows. */
  revisions: defineTable({
    boardId: v.id("boards"),
    rev: v.number(),
    facts: v.object(factsFields),
    at: v.number(),
  }).index("by_boardId_and_rev", ["boardId", "rev"]),

  pages: defineTable({
    boardId: v.id("boards"),
    label: v.string(),
    kind: v.union(v.literal("url"), v.literal("text"), v.literal("sample")),
    url: v.optional(v.string()),
    /** The live wording of a built-in practice page. Reading it copies it into `text`. */
    sampleBody: v.optional(v.string()),
    /** What the last accepted read saw. */
    text: v.optional(v.string()),
    /** The page was longer than we keep, so this is only the first part. */
    cut: v.optional(v.boolean()),
    readAt: v.optional(v.number()),
    readVia: v.optional(v.union(v.literal("firecrawl"), v.literal("pasted"), v.literal("sample"))),
    /** Reads are numbered when they start. A slower, older read never replaces a newer one. */
    lastTicket: v.number(),
    shownTicket: v.number(),
    reading: v.optional(v.object({ ticket: v.number(), startedAt: v.number() })),
    problem: v.optional(v.string()),
    claimedBy: v.optional(v.string()),
    ruledOut: v.array(v.string()),
  }).index("by_boardId", ["boardId"]),

  events: defineTable({
    boardId: v.id("boards"),
    text: v.string(),
    tone: v.union(v.literal("changed"), v.literal("cleared"), v.literal("wrong"), v.literal("note")),
    at: v.number(),
  }).index("by_boardId", ["boardId"]),
});
