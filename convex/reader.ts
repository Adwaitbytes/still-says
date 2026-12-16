import { v } from "convex/values";
import { internal } from "./_generated/api";
import { env, internalAction } from "./_generated/server";

const ENDPOINT = "https://api.firecrawl.dev/v2/scrape";
// Every PDF page costs a credit. Event details are on the first few.
const PDF_PAGES = 3;

type Scrape = { success?: boolean; data?: { markdown?: string; metadata?: { statusCode?: number; totalPages?: number } } };
type Outcome = { text: string; cut: boolean } | { problem: string };

async function scrape(url: string, apiKey: string): Promise<Outcome> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        url,
        formats: ["markdown"],
        // Dates often sit in the header, which the main-content filter would drop.
        onlyMainContent: false,
        // Firecrawl serves pages up to two days old by default. An old copy would call a fixed page wrong.
        maxAge: 0,
        storeInCache: false,
        parsers: [{ type: "pdf", maxPages: PDF_PAGES }],
        timeout: 45_000,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    console.error("Firecrawl request failed", error);
    return { problem: "The page could not be reached. Try again, or paste what it says." };
  }
  if (!response.ok) return { problem: explain(response.status) };
  let reply: Scrape;
  try {
    reply = (await response.json()) as Scrape;
  } catch (error) {
    console.error("Firecrawl sent a reply that is not JSON", error);
    return { problem: explain(response.status) };
  }
  const { success, data } = reply;
  const status = data?.metadata?.statusCode ?? 200;
  if (status >= 400) return { problem: `The page answered with error ${status}. Check the link.` };
  const text = data?.markdown?.trim() ?? "";
  if (!success || text === "") return { problem: "The page opened but had no readable words. Paste what it says." };
  return { text, cut: (data?.metadata?.totalPages ?? 0) > PDF_PAGES };
}

function explain(status: number): string {
  if (status === 402) return "The page reader is out of credits. Paste what the page says for now.";
  if (status === 429) return "The page reader is busy. Try again in a minute.";
  if (status === 408) return "The page took too long to open. Try again, or paste what it says.";
  if (status === 401 || status === 403) return "The page reader refused this request. Paste what the page says.";
  return "The page could not be read. Try again, or paste what it says.";
}

export const read = internalAction({
  args: { pageId: v.id("pages"), ticket: v.number(), url: v.string() },
  returns: v.null(),
  handler: async (ctx, { pageId, ticket, url }) => {
    const outcome: Outcome = env.FIRECRAWL_API_KEY
      ? await scrape(url, env.FIRECRAWL_API_KEY)
      : { problem: "Live reading is not set up here yet. Paste what the page says." };
    if ("text" in outcome) await ctx.runMutation(internal.pages.finishRead, { pageId, ticket, ...outcome });
    else await ctx.runMutation(internal.pages.failRead, { pageId, ticket, problem: outcome.problem });
    return null;
  },
});
