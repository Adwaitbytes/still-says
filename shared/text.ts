/** Turns a page's markdown into the lines a visitor would read. Struck-out words no longer count. */
export function toLines(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/[\uFF01-\uFF5E\u{1D400}-\u{1D7FF}]/gu, (ch) => ch.normalize("NFKC"))
        .replace(/~~[^~]{0,300}~~/g, " ")
        .replace(/!\[[^\][]{0,300}\]\([^()]{0,2000}\)/g, " ")
        .replace(/\[([^\][]{0,500})\]\([^()]{0,2000}\)/g, "$1")
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, "$1")
        .replace(/^\s*(#{1,6}|>|[-*+])\s+/, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/(^|[^\w*])[*_]([^*_]+)[*_](?=$|[^\w*])/g, "$1$2")
        .replace(/\|/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .flatMap(sentences)
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
}

const LONG = 600;

/** Breaks an unusually long line at sentence ends, so no single line can be expensive to search. */
function sentences(line: string): string[] {
  const out: string[] = [];
  let rest = line;
  while (rest.length > LONG) {
    const head = rest.slice(0, LONG);
    const stop = head.lastIndexOf(". ");
    const space = head.lastIndexOf(" ");
    const cut = stop > 0 ? stop + 1 : space > 0 ? space : LONG;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  return [...out, rest];
}

/** Cuts a long paragraph down to the sentence around [start, end). */
export function clip(line: string, start: number, end: number, max = 200) {
  if (line.length <= max) return { line, start, end };
  const before = line.slice(0, start);
  const sentence = Math.max(before.lastIndexOf(". "), before.lastIndexOf("! "), before.lastIndexOf("? "));
  let from = sentence >= 0 ? sentence + 2 : 0;
  if (start - from > max / 2) from = line.indexOf(" ", start - max / 2) + 1;
  if (from > start) from = start;
  const stop = line.slice(end).search(/[.!?](\s|$)/);
  let to = stop >= 0 ? end + stop + 1 : line.length;
  if (to - from > max) to = Math.max(end, from + max);
  const head = from > 0 ? "… " : "";
  const tail = to < line.length ? " …" : "";
  return {
    line: head + line.slice(from, to) + tail,
    start: start - from + head.length,
    end: end - from + head.length,
  };
}

/** Stable short key for a sentence, so a person's ruling follows the words and not the position. */
export function keyOf(text: string): string {
  let h = 5381;
  for (const ch of text.toLowerCase().replace(/\s+/g, " ")) h = ((h * 33) ^ ch.codePointAt(0)!) >>> 0;
  return h.toString(36);
}
