import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const KEY = "organiser-key-000000000000000001";
const FACTS = { date: "2026-12-19", time: "18:30", place: "Kiln House, Studio 2" };

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
type T = ReturnType<typeof setup>;

const create = (t: T, key = KEY) =>
  t.mutation(api.boards.create, { key, name: "Synth Night", facts: FACTS, tz: "Asia/Kolkata" });

async function newBoard(t: T) {
  const made = await create(t);
  if (made.status !== "ok") throw new Error(made.status);
  return made.boardId;
}
async function addUrl(t: T, boardId: Id<"boards">) {
  const r = await t.mutation(api.pages.add, { boardId, key: KEY, label: "Listing", source: "https://events.example.org/a" });
  if (r.status !== "ok") throw new Error(JSON.stringify(r));
  return r.pageId;
}
const view = async (t: T, boardId: Id<"boards">) => (await t.query(api.boards.get, { boardId, key: KEY }))!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("boards", () => {
  it("creates one board when the same request arrives twice", async () => {
    const t = setup();
    const [a, b] = await Promise.all([create(t), create(t)]);
    expect(a).toEqual(b);
    expect(await t.run((ctx) => ctx.db.query("boards").take(10))).toHaveLength(1);
  });

  it("rejects impossible facts", async () => {
    const t = setup();
    const bad = { key: KEY, name: "X", facts: { ...FACTS, date: "2026-02-31" }, tz: "Asia/Kolkata" };
    await expect(t.mutation(api.boards.create, bad)).rejects.toThrow(/date/i);
    await expect(t.mutation(api.boards.create, { ...bad, facts: { ...FACTS, time: "25:00" } })).rejects.toThrow(/time/i);
    await expect(t.mutation(api.boards.create, { ...bad, facts: FACTS, tz: "Mars/Olympus" })).rejects.toThrow(/zone/i);
  });

  it("lets anyone with the link look but only the key holder change it", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const seen = await t.query(api.boards.get, { boardId });
    expect(seen).toMatchObject({ canEdit: false, name: "Synth Night" });
    expect(JSON.stringify(seen)).not.toContain(KEY);
    const attempt = { boardId, key: "someone-elses-key-00000000000000", expectedRev: 1, facts: { ...FACTS, time: "19:30" } };
    await expect(t.mutation(api.boards.changeFacts, attempt)).rejects.toThrow(/organiser link/i);
  });

  it("flips every sample page that states the old time, and leaves the silent one alone", async () => {
    const t = setup();
    const made = await t.mutation(api.boards.createSample, { key: KEY });
    if (made.status !== "ok") throw new Error(made.status);
    const before = await view(t, made.boardId);
    expect(before.pages.map((p) => p.verdict)).toEqual(["current", "current", "current", "silent", "current", "current"]);
    await t.mutation(api.boards.changeFacts, {
      boardId: made.boardId, key: KEY, expectedRev: 1, facts: { ...before.facts, time: "19:30" },
    });
    const after = await view(t, made.boardId);
    expect(after.pages.map((p) => p.verdict)).toEqual(["stale", "stale", "stale", "silent", "stale", "stale"]);
    expect(after.previous?.time).toBe("18:30");
  });

  it("does not offer to read links when the reader key is blank", async () => {
    vi.stubEnv("FIRECRAWL_API_KEY", "");
    const t = setup();
    expect((await view(t, await newBoard(t))).canReadLinks).toBe(false);
  });

  it("stops a stale tab from silently overwriting a newer change", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const change = (expectedRev: number, time: string) =>
      t.mutation(api.boards.changeFacts, { boardId, key: KEY, expectedRev, facts: { ...FACTS, time } });
    expect(await change(1, "19:30")).toEqual({ status: "ok", rev: 2 });
    expect(await change(1, "20:00")).toEqual({ status: "conflict", rev: 2 });
    expect((await view(t, boardId)).facts.time).toBe("19:30");
  });

  it("does not record a change when nothing changed", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const same = await t.mutation(api.boards.changeFacts, { boardId, key: KEY, expectedRev: 1, facts: FACTS });
    expect(same).toEqual({ status: "same", rev: 1 });
  });
});

describe("limits on strangers", () => {
  const at = (ip: string) => ({ ip, userAgent: "test" });
  const keyFor = (n: number) => `organiser-key-${String(n).padStart(20, "0")}`;

  it("treats a broken organiser key as a viewer instead of failing the page", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    expect(await t.query(api.boards.get, { boardId, key: "junk" })).toMatchObject({ canEdit: false });
    await expect(t.mutation(api.boards.create, { key: "junk", name: "X", facts: FACTS, tz: "UTC" })).rejects.toThrow(/not complete/);
  });

  it("stops one address from making boards without locking out everyone else", async () => {
    const t = setup();
    const make = (ip: string, n: number) => t.withRequestMetadata(at(ip)).mutation(api.boards.createSample, { key: keyFor(n) });
    const flood = [];
    for (let n = 0; n < 41; n++) flood.push((await make("203.0.113.7", n)).status);
    expect(flood.filter((s) => s === "ok")).toHaveLength(40);
    expect(flood.at(-1)).toBe("busy");
    expect((await make("198.51.100.2", 99)).status).toBe("ok");
  });

  it("does not count local development as one address", async () => {
    const t = setup();
    for (let n = 0; n < 45; n++) {
      const made = await t.withRequestMetadata(at("127.0.0.1")).mutation(api.boards.createSample, { key: keyFor(n) });
      expect(made.status).toBe("ok");
    }
  });

  it("stops one address from spending everyone's live reads across many boards", async () => {
    const t = setup();
    const statuses: (string | undefined)[] = [];
    for (let b = 0; b < 8; b++) {
      const key = keyFor(b);
      const me = t.withRequestMetadata(at("203.0.113.7"));
      const made = await me.mutation(api.boards.create, { key, name: "X", facts: FACTS, tz: "UTC" });
      if (made.status !== "ok") throw new Error();
      for (let p = 0; p < 10; p++) {
        const r = await me.mutation(api.pages.add, { boardId: made.boardId, key, label: "", source: `https://events.example.org/${b}/${p}` });
        if (r.status !== "ok") throw new Error();
        statuses.push((await t.run((ctx) => ctx.db.get("pages", r.pageId)))?.problem);
      }
    }
    expect(statuses.filter((problem) => problem === undefined)).toHaveLength(60);
    expect(statuses.at(-1)).toMatch(/used up/);
  });

  it("keeps only the latest history of a busy board", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    for (let i = 0; i < 70; i++) {
      vi.setSystemTime(Date.now() + 5_000);
      await t.mutation(api.boards.changeFacts, { boardId, key: KEY, expectedRev: i + 1, facts: { ...FACTS, time: i % 2 ? "18:30" : "19:30" } });
    }
    const kept = await t.run(async (ctx) => ({ events: (await ctx.db.query("events").take(200)).length, revisions: (await ctx.db.query("revisions").take(200)).length }));
    expect(kept).toEqual({ events: 50, revisions: 20 });
  });

  it("caps how much one board can change in a day", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    const edits = async () => {
      for (let i = 0; i < 600; i++) {
        vi.setSystemTime(Date.now() + 2_000);
        await t.mutation(api.pages.claim, { pageId, key: KEY, name: i % 2 ? null : "Asha" });
      }
    };
    await expect(edits()).rejects.toThrow(/RateLimited/);
  });
});

describe("reading pages", () => {
  it("never calls a page right when only part of it was read", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    const filler = Array.from({ length: 4_000 }, (_, i) => `Gallery caption ${i}`).join("\n");
    await t.mutation(internal.pages.finishRead, { pageId, ticket: 1, text: `Doors 6:30 PM\n${filler}\nDoors 5:00 PM`, cut: false });
    expect((await view(t, boardId)).pages[0]).toMatchObject({ verdict: "other", cut: true });
  });

  it("lets a lost read be started again instead of spinning for ever", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    await addUrl(t, boardId);
    expect((await view(t, boardId)).pages[0].readingSince).not.toBeNull();
  });

  it("never lets an older read replace a newer one", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await t.mutation(api.pages.read, { pageId, key: KEY });
    await t.mutation(internal.pages.finishRead, { pageId, ticket: 2, text: "Doors 7:30 PM", cut: false });
    await t.mutation(internal.pages.finishRead, { pageId, ticket: 1, text: "Doors 6:30 PM", cut: false });
    expect((await view(t, boardId)).pages[0].check?.time.hits[0].line).toBe("Doors 7:30 PM");
  });

  it("starts one read for a double click", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    const again = await t.mutation(api.pages.read, { pageId, key: KEY });
    expect(again.status).toBe("already");
  });

  it("keeps the last good read when a later one fails", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    await t.mutation(internal.pages.finishRead, { pageId, ticket: 1, text: "Doors 6:30 PM", cut: false });
    await t.mutation(api.pages.read, { pageId, key: KEY });
    await t.mutation(internal.pages.failRead, { pageId, ticket: 2, problem: "The page returned 404." });
    const page = (await view(t, boardId)).pages[0];
    expect(page).toMatchObject({ verdict: "current", problem: "The page returned 404.", readingSince: null });
  });

  it("clears a practice page only after its own words change and it is read again", async () => {
    const t = setup();
    const made = await t.mutation(api.boards.createSample, { key: KEY });
    if (made.status !== "ok") throw new Error(made.status);
    const { facts, pages } = await view(t, made.boardId);
    const pageId = pages[0]._id;
    await t.mutation(api.boards.changeFacts, { boardId: made.boardId, key: KEY, expectedRev: 1, facts: { ...facts, time: "19:30" } });
    await t.mutation(api.pages.read, { pageId, key: KEY });
    expect((await view(t, made.boardId)).pages[0].verdict).toBe("stale");
    const body = (await t.query(api.pages.practice, { pageId }))!.body;
    await t.mutation(api.pages.editPractice, { pageId, key: KEY, body: body.replace("6:30 PM", "7:30 PM") });
    expect((await view(t, made.boardId)).pages[0]).toMatchObject({ verdict: "stale", hasUnseenEdit: true });
    await t.mutation(api.pages.read, { pageId, key: KEY });
    expect((await view(t, made.boardId)).pages[0]).toMatchObject({ verdict: "current", hasUnseenEdit: false });
  });

  it("gives a page to one person at a time", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    const claim = (name: string) => t.mutation(api.pages.claim, { pageId, key: KEY, name });
    const results = await Promise.all([claim("Asha"), claim("Ravi")]);
    expect(results).toEqual([{ status: "ok" }, { status: "taken", by: "Asha" }]);
  });

  it("lets a person rule a sentence out and take it back", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const r = await t.mutation(api.pages.add, { boardId, key: KEY, label: "Chat", source: "Quiz night is at 8 PM" });
    if (r.status !== "ok") throw new Error();
    const hit = (await view(t, boardId)).pages[0].check!.time.hits[0];
    expect((await view(t, boardId)).pages[0].verdict).toBe("other");
    await t.mutation(api.pages.rule, { pageId: r.pageId, key: KEY, hitKey: hit.key, out: true });
    expect((await view(t, boardId)).pages[0]).toMatchObject({ verdict: "ignored", ruledOutCount: 1 });
    await t.mutation(api.pages.resetRulings, { pageId: r.pageId, key: KEY });
    expect((await view(t, boardId)).pages[0].verdict).toBe("other");
  });

  it.each(["http://localhost:3000", "https://10.0.0.8/x", "http://printer.local/a", "ftp://example.org", "https://user:pw@example.org/"])(
    "refuses to read %s",
    async (source) => {
      const t = setup();
      const boardId = await newBoard(t);
      const r = await t.mutation(api.pages.add, { boardId, key: KEY, label: "", source });
      expect(r.status).toBe("invalid");
    },
  );

  it("caps pages per board", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    for (let i = 0; i < 12; i++) await t.mutation(api.pages.add, { boardId, key: KEY, label: "", source: `Doors 6:30 PM, copy ${i}` });
    const r = await t.mutation(api.pages.add, { boardId, key: KEY, label: "", source: "one more at 6:30 PM" });
    expect(r.status).toBe("invalid");
  });
});

describe("Firecrawl reader (stubbed network)", () => {
  async function readWith(reply: () => Promise<Response>) {
    vi.stubEnv("FIRECRAWL_API_KEY", "test-key");
    const fetchStub = vi.fn((_url: string, _init: RequestInit) => reply());
    vi.stubGlobal("fetch", fetchStub);
    const t = setup();
    const boardId = await newBoard(t);
    await addUrl(t, boardId);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    return { page: (await view(t, boardId)).pages[0], fetchStub };
  }
  const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

  it("asks for a fresh page, never a cached one", async () => {
    const { page, fetchStub } = await readWith(json(200, { success: true, data: { markdown: "Doors **6:30 PM**", metadata: { statusCode: 200 } } }));
    expect(JSON.parse(fetchStub.mock.calls[0][1].body as string)).toMatchObject({ url: "https://events.example.org/a", maxAge: 0 });
    expect(page).toMatchObject({ verdict: "current", readVia: "firecrawl" });
  });
  it("does not trust a page that answered with an error", async () => {
    const { page } = await readWith(json(200, { success: true, data: { markdown: "Not found 6:30 PM", metadata: { statusCode: 404 } } }));
    expect(page.verdict).toBe("unread");
    expect(page.problem).toMatch(/404/);
  });
  it.each([
    [402, /credits/],
    [429, /busy/],
    [403, /refused/],
    [500, /could not/i],
  ])("explains a %i from the reader", async (status, message) => {
    const { page } = await readWith(json(status, { success: false, error: "secret internal detail" }));
    expect(page.problem).toMatch(message);
    expect(page.problem).not.toContain("secret");
  });
  it("survives a dropped connection", async () => {
    const { page } = await readWith(() => Promise.reject(new TypeError("network")));
    expect(page).toMatchObject({ verdict: "unread", readingSince: null });
  });
  it("survives a reply that is not JSON", async () => {
    const { page } = await readWith(async () => new Response("<html>gateway</html>", { status: 200 }));
    expect(page).toMatchObject({ verdict: "unread", readingSince: null });
    expect(page.problem).toMatch(/could not be read/);
  });
  it("pays for at most three pages of a PDF, and says when there were more", async () => {
    const { page, fetchStub } = await readWith(json(200, { success: true, data: { markdown: "Doors 6:30 PM", metadata: { statusCode: 200, totalPages: 40 } } }));
    expect(JSON.parse(fetchStub.mock.calls[0][1].body as string)).toMatchObject({ parsers: [{ type: "pdf", maxPages: 3 }] });
    expect(page).toMatchObject({ verdict: "other", cut: true });
  });
});

describe("rechecking after a change", () => {
  async function changed(text: string) {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    await t.mutation(internal.pages.finishRead, { pageId, ticket: 1, text, cut: false });
    await t.mutation(api.boards.changeFacts, { boardId, key: KEY, expectedRev: 1, facts: { ...FACTS, time: "19:30" } });
    return { t, boardId, pageId };
  }
  const ticketOf = async (t: T, pageId: Id<"pages">) => (await t.run((ctx) => ctx.db.get("pages", pageId)))!.lastTicket;

  it("reads a page that is still wrong", async () => {
    const { t, boardId, pageId } = await changed("Doors 6:30 PM");
    await t.mutation(internal.pages.recheck, { boardId, rev: 2, round: 0 });
    expect(await ticketOf(t, pageId)).toBe(2);
  });
  it("does not spend a read on a page that is already right", async () => {
    const { t, boardId, pageId } = await changed("Doors 7:30 PM");
    await t.mutation(internal.pages.recheck, { boardId, rev: 2, round: 0 });
    expect(await ticketOf(t, pageId)).toBe(1);
  });
  it("stops when the facts have moved on again", async () => {
    const { t, boardId, pageId } = await changed("Doors 6:30 PM");
    await t.mutation(internal.pages.recheck, { boardId, rev: 1, round: 0 });
    expect(await ticketOf(t, pageId)).toBe(1);
  });
  it("stops a board from spending every credit", async () => {
    const t = setup();
    const boardId = await newBoard(t);
    const pageId = await addUrl(t, boardId);
    const statuses: string[] = [];
    for (let i = 0; i < 16; i++) {
      await t.mutation(internal.pages.finishRead, { pageId, ticket: i + 1, text: "Doors 6:30 PM", cut: false });
      statuses.push((await t.mutation(api.pages.read, { pageId, key: KEY })).status);
    }
    expect(statuses.filter((s) => s === "started")).toHaveLength(14);
    expect(statuses.at(-1)).toBe("limited");
  });
});

describe("cleanup", () => {
  it("deletes an expired board and everything under it", async () => {
    const t = setup();
    await t.mutation(api.boards.createSample, { key: KEY });
    await t.mutation(api.boards.createSample, { key: `${KEY}-second` });
    vi.setSystemTime(Date.now() + 60 * 86_400_000);
    await t.mutation(internal.cleanup.sweep, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const left = await t.run(async (ctx) =>
      (await Promise.all((["boards", "boardKeys", "revisions", "pages", "events"] as const).map((n) => ctx.db.query(n).take(50)))).flat(),
    );
    expect(left).toEqual([]);
  });
});
