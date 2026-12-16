type Token = { word: string; raw: string; start: number; end: number };

const SAME: Record<string, string> = {
  street: "st", road: "rd", avenue: "ave", building: "bldg", floor: "fl", centre: "center", "&": "and", saint: "st",
};

function tokenize(text: string): Token[] {
  return [...text.matchAll(/[\p{L}\p{N}\p{M}]+|&/gu)].map((m) => {
    const word = m[0].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return { word: SAME[word] ?? word, raw: m[0], start: m.index, end: m.index + m[0].length };
  });
}

const words = (place: string) => tokenize(place).map((t) => t.word);

export const samePlace = (a: string, b: string) => words(a).join(" ") === words(b).join(" ");

/** `certain` is false when the words may name somewhere else, as in "Grand Kiln House" or "Kiln House, Studio 3". */
export type PlaceMention = { start: number; end: number; place: string; certain: boolean };

const ROOMS = new Set(["room", "studio", "hall", "stage", "suite", "gate", "screen", "level", "fl", "theatre", "theater", "lab", "auditorium", "saal", "raum", "sala", "salle", "deck", "court", "block"]);
const OTHER_BEFORE = new Set(["old", "new", "grand", "great", "little", "royal", "upper", "lower", "north", "south", "east", "west"]);
const OTHER_AFTER = new Set(["annex", "annexe", "hotel", "extension", "parking"]);
const NEARBY = /\b(?:near|opposite|behind|beside|next to|across from|close to)\s+(?:the\s+)?$/i;

/** Room numbers named in a run of words, as in "studio 2". */
function roomsIn(tokens: Token[]): { name: string; end: number }[] {
  return tokens.flatMap((t, i) => {
    const next = tokens.at(i + 1);
    return ROOMS.has(t.word) && next && /^(?:\d+[A-Za-z]?|[A-Z])$/.test(next.raw) ? [{ name: `${t.word} ${next.word}`, end: next.end }] : [];
  });
}

type Needle = { place: string; words: string[]; rooms: Set<string>; whole: boolean; certain: boolean };

/** Prepares a search for any of the places this event has had. */
export function placeFinder(places: string[]): (line: string) => PlaceMention[] {
  const known = places.map((place) => {
    const tokens = tokenize(place);
    return { place, words: tokens.map((t) => t.word), head: words(place.split(",")[0]), rooms: new Set(roomsIn(tokens).map((r) => r.name)) };
  }).sort((a, b) => b.words.length - a.words.length);
  const headCount = new Map<string, number>();
  for (const k of known) headCount.set(k.head.join(" "), (headCount.get(k.head.join(" ")) ?? 0) + 1);
  const needles: Needle[] = [
    ...known.map((k) => ({ place: k.place, words: k.words, rooms: k.rooms, whole: true, certain: true })),
    ...known.map((k) => ({ place: k.place, words: k.head, rooms: k.rooms, whole: false, certain: headCount.get(k.head.join(" ")) === 1 })),
  ].filter((n) => n.words.length > 0);

  return (line) => {
    const tokens = tokenize(line);
    const at = new Map<string, number[]>();
    tokens.forEach((t, i) => at.set(t.word, [...(at.get(t.word) ?? []), i]));
    const found: PlaceMention[] = [];
    for (const needle of needles) {
      for (const i of at.get(needle.words[0]) ?? []) {
        if (!needle.words.every((w, j) => tokens.at(i + j)?.word === w)) continue;
        const last = i + needle.words.length - 1;
        const { start, end } = { start: tokens[i].start, end: tokens[last].end };
        if (found.some((f) => start < f.end && end > f.start)) continue;
        const match = widen(line, tokens, i, last, needle);
        // "KILN HOUSE (Studio 2)" ends at its bracket, so a correction does not leave one behind.
        if (line[match.end] === ")" && line.slice(match.start, match.end).includes("(")) match.end++;
        found.push({ place: needle.place, ...match });
      }
    }
    return found.sort((a, b) => a.start - b.start);
  };
}

const STREET_AFTER = /^,\s*(?:\d+\w?\s+)?(?:[\p{L}'’]+\s+){1,3}(?:road|rd|street|st|lane|ln|avenue|ave|marg|square)\b/iu;

/** The page gives the old place's address too, so swapping only the name would leave a mixture. */
export const hasAddressAfter = (line: string, end: number) => STREET_AFTER.test(line.slice(end, end + 60));

/** Looks at the words either side for signs that this is a different place with a similar name. */
function widen(line: string, tokens: Token[], first: number, last: number, needle: Needle) {
  const { start } = tokens[first];
  const { end } = tokens[last];
  const before = first > 0 ? tokens[first - 1] : null;
  const after = tokens.at(last + 1);
  if (before && OTHER_BEFORE.has(before.word) && /^\s+$/.test(line.slice(before.end, start))) return { start: before.start, end, certain: false };
  if (after && OTHER_AFTER.has(after.word) && /^\s+$/.test(line.slice(end, after.start))) return { start, end: after.end, certain: false };
  if (NEARBY.test(line.slice(Math.max(0, start - 30), start))) return { start, end, certain: false };
  if (!needle.whole && needle.rooms.size > 0) {
    const rooms = roomsIn(tokens.slice(last + 1, last + 7));
    if (rooms.length > 0 && !rooms.some((r) => needle.rooms.has(r.name))) return { start, end: rooms[0].end, certain: false };
  }
  // "the library cafe" is not the place called Library.
  if (first === last && /^\p{Ll}/u.test(tokens[first].raw) && /^\p{Lu}/u.test(needle.place)) return { start, end, certain: false };
  return { start, end, certain: needle.certain };
}
