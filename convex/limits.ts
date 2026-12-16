import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { sha256 } from "./sha256";

const DAY = 24 * HOUR;

export const limits = new RateLimiter(components.rateLimiter, {
  // Per-address limits come first, so one script runs out before it can use up what everyone shares.
  newBoardsPerAddress: { kind: "token bucket", rate: 60, period: HOUR, capacity: 40 },
  readsPerAddress: { kind: "fixed window", rate: 60, period: DAY },
  // Every first visit makes a practice board, so this has to survive a busy launch.
  newBoards: { kind: "token bucket", rate: 3_000, period: HOUR, capacity: 1_000 },
  // Every live read costs a Firecrawl credit, so there is a ceiling for everyone and one per board.
  readsForEveryone: { kind: "fixed window", rate: 150, period: DAY },
  readsPerBoard: { kind: "token bucket", rate: 40, period: DAY, capacity: 15 },
  editsPerBoard: { kind: "token bucket", rate: 60, period: MINUTE, capacity: 60 },
  editsPerBoardPerDay: { kind: "fixed window", rate: 500, period: DAY },
});

/** Counts one change to a board. Throws when there have been too many. */
export async function spendEdit(ctx: MutationCtx, boardId: Id<"boards">) {
  await limits.limit(ctx, "editsPerBoard", { key: boardId, throws: true });
  await limits.limit(ctx, "editsPerBoardPerDay", { key: boardId, throws: true });
}

/** Who is asking, as a hash, or null when the app itself is. One IPv6 household counts once. */
export async function addressOf(ctx: MutationCtx): Promise<string | null> {
  const { ip } = await ctx.meta.getRequestMetadata();
  // Only local development arrives from loopback. A deployed app always sees the visitor's own address.
  if (ip === null || ip === "127.0.0.1" || ip === "::1") return null;
  return await sha256(ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip);
}

export async function forgetBoardLimits(ctx: MutationCtx, boardId: Id<"boards">) {
  for (const name of ["readsPerBoard", "editsPerBoard", "editsPerBoardPerDay"] as const) await limits.reset(ctx, name, { key: boardId });
}
