# Still Says

Your event moved. Still Says shows which of your pages still give the old date, time or place, quotes the line, writes the correction in that page's own format, and clears the page only when the page itself has changed.

**Live:** https://silent-sandpiper-95.convex.site

## Try it in a minute

No account and no second person needed.

1. Open [the app](https://silent-sandpiper-95.convex.site). The poster is a made-up event with six practice pages.
2. Press **Move the start to 7:30 PM**. Five pages now still say 6:30 PM, including one that says `18:30` and one that says `13:00 UTC`.
3. On **Ticket page**, press **Edit this page**, change 6:30 to 7:30 and save. It is still marked out of date, because nobody has read it again.
4. Press **Read again**. Now it clears. **Open page** shows the same words with your own eyes.
5. Paste any message with a date or time into the box under the list, or press **Check my event** to use your own.

## Why it exists

Organisers publish the same facts in many places, then one of them changes. On 16 December 2026 we compared 96 listings in one public meetup directory with the page each listing links to. Five disagreed: one by a week, one by an hour, one by seven hours, one by a weekday, and one by a weekday and an hour. Run `npm run eval` to repeat the comparison on the saved copy, and follow the links in the app to see both sides.

Page monitors tell you when a page changed. The page that sends people to the wrong door is the one that did not.

## How it decides

The checker is plain TypeScript in [`shared/`](shared), with no AI model. It keeps the last 20 versions of the facts, so it can tell "this is our old time" from "this is some other time".

| Answer | Meaning |
|---|---|
| Right | The page gives the current facts, none of the old ones, and does not leave out the one that changed |
| Out of date | The page gives a fact that used to be true |
| Contradicts itself | Old and new together, or a date with the wrong weekday |
| Not sure | The words leave doubt: a time never announced, another room, a cancelled event, a time under another date, or a page too long to read in full. A person decides |
| Does not say | Nothing recognisable, or the fact that changed is missing |
| Ignored by you | A person said the sentence is about something else. It is never counted as right |

When the words leave doubt, the answer is "Not sure", never "Right". The tests in [`shared/facts.test.ts`](shared/facts.test.ts) include every sentence that fooled an earlier version. "Moved from 6:30 PM to 7:30 PM" is understood as a correct page, not an old one.

## What runs where

```
browser ── useQuery ──▶ boards.get ── checks stored page words against every version of the facts
   │
   └─ mutations ──▶ changeFacts, pages.read ── scheduler ──▶ reader.read ──▶ Firecrawl
                                                                  │
                        finishRead keeps it only if its ticket is newer ◀┘
```

- **Convex** holds the shared state and enforces the rules. Verdicts are computed in the query and never stored, so no verdict can be out of date. Reads are numbered when they start, and an older read can never replace a newer one (`accept` in [`convex/pages.ts`](convex/pages.ts)). A change made from a stale tab is refused (`changeFacts` in [`convex/boards.ts`](convex/boards.ts)). After a change, pages that are still wrong are read again after 10 minutes, then at gaps of 1, 6 and 24 hours.
- **Firecrawl** reads the live pages ([`convex/reader.ts`](convex/reader.ts)). The request sets `maxAge: 0`, because the default may return a copy up to two days old, which would call a fixed page wrong. Without Firecrawl, links cannot be read and only pasted words can be checked.

## Run it yourself

Needs Node 22 or newer.

```bash
npm install
npm run dev
```

To read live links, add a Firecrawl key to the deployment:

```bash
npx convex env set FIRECRAWL_API_KEY
```

Checks:

```bash
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
npm run eval
```

Deploy the backend and the site together to `https://<deployment>.convex.site`:

```bash
npx convex login
npm run deploy
npx convex env set FIRECRAWL_API_KEY --prod
```

## Limits

- It reads English dates and times. It does not read words inside images, or pages behind a sign-in.
- It recognises places you have entered. A venue it has never heard of is questioned when the page names no place of yours, but it cannot be spotted in every wording.
- Some sites show times in the visitor's zone. If such a page names no zone, the answer may be "Not sure".
- It checks when an event starts, not when it ends.
- A bare `9:00` with no other clue could be morning or evening. It is read as whichever matches.
- A listing that puts each event's date and time on separate lines can mix up neighbouring events. Use "Not about this event" for those.
- Very long pages are checked up to 40,000 characters, and PDFs up to three pages. The app says so and does not count them as right.
- Per-visitor and shared daily limits protect the Firecrawl credits.
- Practice pages are stored in this app and are read from its database, not through Firecrawl.
- Anyone with the organiser link can edit that board. Boards are deleted after 45 days without a change, practice boards after two.

The code is under the licence in [LICENSE.txt](LICENSE.txt).
