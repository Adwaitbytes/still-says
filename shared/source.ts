/** What someone pasted into "add a page": a link we can reread, or words we can only check once. */
export type Source = { kind: "url"; url: string } | { kind: "text"; text: string } | { kind: "invalid"; why: string };

export const TEXT_MAX = 20_000;
/** A read that has not come back by now is treated as lost and may be started again. */
export const READ_LOST_AFTER = 90_000;
const URL_MAX = 1_000;

export function parseSource(raw: string): Source {
  const value = raw.trim();
  if (value === "") return { kind: "invalid", why: "Paste a link or the words people were sent." };
  const bare = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?$/i.test(value);
  if (!/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(value) && !bare) {
    if (value.length > TEXT_MAX) return { kind: "invalid", why: "That is too long. Paste only the part about the event." };
    return { kind: "text", text: value };
  }
  let url: URL;
  try {
    url = new URL(bare ? `https://${value}` : value);
  } catch {
    return { kind: "invalid", why: "That link is not complete." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { kind: "invalid", why: "Only http and https links can be read." };
  if (url.username || url.password) return { kind: "invalid", why: "Remove the sign-in details from that link." };
  if (value.length > URL_MAX) return { kind: "invalid", why: "That link is too long." };
  if (!isPublicHost(url.hostname)) return { kind: "invalid", why: "That address is not on the public web." };
  url.hash = "";
  return { kind: "url", url: url.toString() };
}

function isPublicHost(host: string): boolean {
  if (host.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(host)) return false;
  if (!host.includes(".")) return false;
  return !/\.(?:local|localhost|internal|lan|home|test|invalid|example)\.?$/i.test(host);
}

export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");
