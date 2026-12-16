# Hackathon log

- **Project:** Still Says
- **Event:** Build Break
- **What it does:** When an event moves, shows which of its pages still give the old date, time or place, quotes the line, writes the correction, and clears a page only when the page itself has been read again.
- **Live app:** https://silent-sandpiper-95.convex.site
- **Repo:** https://github.com/Adwaitbytes/still-says
- **Frontend:** Convex static hosting
- **Convex deployment:** https://silent-sandpiper-95.convex.cloud
- **Components:** @convex-dev/rate-limiter, @convex-dev/static-hosting
- **Partner stack:** convex, firecrawl
- **Convex features:** schema, tables, indexes, queries, mutations, actions, crons, scheduled functions, realtime queries
- **Auth:** none
- **AI models:** none
- **Started:** 2026-12-15T22:48:49Z
- **Last updated:** 2026-12-16T21:28:31Z

## Partner evidence

- **Convex:** shared boards, versioned facts, numbered page reads, scheduled rechecks, hourly cleanup and the live screen (`convex/schema.ts`, `convex/boards.ts`, `convex/pages.ts`, `convex/crons.ts`, `src/BoardView.tsx`)
- **Firecrawl:** reads each linked page fresh through the v2 scrape API when an API key is set; real public pages have been read on the development deployment, not yet on the live site (`convex/reader.ts`, `convex/pages.ts`)

## Log

### 2026-12-15
Started a Convex app from the React + Vite template. It has a `numbers` table, a
`listNumbers` query, an `addNumber` mutation, and a sample action, and the page
reads and writes numbers in realtime via `useQuery`/`useMutation`. No Git repo
yet, so these dates come from file modification times and are weaker evidence
(`convex/schema.ts`, `convex/myFunctions.ts`, `src/App.tsx`).

### 2026-12-16 - working tree
Replaced the template with Still Says. Changing the date, time or place on the
poster marks every page that still gives the old one, including other spellings
such as `18:30`, `13:00 UTC` and "half past six", and writes the fix in that page's
own format (`shared/facts.ts`, `shared/times.ts`, `src/PageRow.tsx`). Verdicts are
worked out in the query and never stored, an older read cannot replace a newer
one, and a stale tab cannot overwrite a newer change (`convex/boards.ts`,
`convex/pages.ts`). Compared 96 real directory listings with their own event pages
and found 5 that disagree (`eval/run.ts`). Automated reviews found
pages wrongly marked right, so doubtful wording now reads "Not sure", and most of
those cases became tests (`shared/context.ts`, `shared/facts.test.ts`). Live page reading is
written but waits for an API key.

### 2026-12-16 - 73a7a74
Published the source and deployed the backend and the site together with Convex
static hosting (`convex/convex.config.ts`). The desktop browser tests pass against
the live URL (`tests/journey.spec.ts`). Reading live links is still off there until
the Firecrawl key is set.

### 2026-12-16 - working tree
Read real pages through Firecrawl on the development deployment. A public event
page came back in about three seconds and was marked right. After the start was
moved, the same page was flagged for both its local time and its time in EST. An
unrelated page read "Not sure" and a missing page reported its 404
(`convex/reader.ts`). A blank reader key no longer invites people to paste links
(`convex/boards.ts`, `convex/boards.test.ts`).
