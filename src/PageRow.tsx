import { useMutation, useQuery } from "convex/react";
import { useState, type CSSProperties } from "react";
import { api } from "../convex/_generated/api";
import { KINDS } from "../shared/facts";
import { READ_LOST_AFTER } from "../shared/source";
import { myName, saveMyName } from "./keys";
import { CopyButton } from "./parts/CopyButton";
import { ago, correction, errorText, isBad, isCertain, linesToFix, say, type Board, type MarkedLine, type Page } from "./words";

const VERDICT: Record<Page["verdict"], { sign: string; text: string }> = {
  current: { sign: "✓", text: "Right" },
  stale: { sign: "✕", text: "Out of date" },
  both: { sign: "✕", text: "Contradicts itself" },
  other: { sign: "?", text: "Not sure" },
  silent: { sign: "–", text: "Does not say" },
  ignored: { sign: "–", text: "Ignored by you" },
  unread: { sign: "?", text: "Not read yet" },
};
const SHOWN = 3;

type Props = { page: Page; board: Board; boardKey: string | undefined; now: number; index: number };

export function PageRow({ page, board, boardKey, now, index }: Props) {
  const read = useMutation(api.pages.read);
  const claim = useMutation(api.pages.claim);
  const rule = useMutation(api.pages.rule);
  const resetRulings = useMutation(api.pages.resetRulings);
  const remove = useMutation(api.pages.remove);
  const [open, setOpen] = useState<"edit" | "paste" | "claim" | null>(null);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const pageId = page._id;
  const lines = linesToFix(page);
  const shown = all ? lines : lines.slice(0, SHOWN);
  const { sign, text } = VERDICT[page.verdict];
  const key = boardKey ?? "";
  const calm = lines.length === 0 && page.problem === null && !page.hasUnseenEdit;
  const weight = calm ? "quiet" : "button";
  const isReading = page.readingSince !== null && now - page.readingSince < READ_LOST_AFTER;
  const run = (work: Promise<unknown>) => {
    setProblem(null);
    work.catch((error: unknown) => setProblem(errorText(error)));
  };
  const take = async (name: string | null) => {
    const result = await claim({ pageId, key, name });
    if (result.status === "taken") setProblem(`${result.by} already has this one.`);
  };

  return (
    <li className={`row ${page.verdict}${calm ? " calm" : ""}`} style={{ "--i": index } as CSSProperties} aria-busy={isReading}>
      <div className="who">
        <h3>{page.label}</h3>
        {page.kind === "url" && <a href={page.url!} target="_blank" rel="noreferrer noopener">{page.host === page.label ? "Open page" : page.host}</a>}
        {page.kind === "sample" && <a href={`/page/${page._id}`} target="_blank" rel="noopener">Open page</a>}
        {page.kind === "text" && <span>Pasted words</span>}
        {board.canEdit && <button type="button" className="quiet" aria-label={`Remove ${page.label}`} onClick={() => run(remove({ pageId, key }))}>Remove</button>}
      </div>

      <p key={page.verdict} className="stamp"><span aria-hidden="true">{sign}</span> {isReading ? "Reading the page" : text}</p>

      <div className="said">
        {shown.map((line) => <Correction key={line.line} line={line} board={board} />)}
        {lines.length > SHOWN && (
          <button type="button" className="quiet" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${lines.length - SHOWN} more`}</button>
        )}
        {lines.length === 0 && <Agrees page={page} board={board} isReading={isReading} />}
        {page.cut && <p className="problem">This page is very long. Only the first part was checked, so it is not counted as right.</p>}
        {page.hasUnseenEdit && <p className="unseen">The page has changed since it was read. Read it again.</p>}
        {page.problem && <p className="problem">{page.problem}</p>}
        {problem && <p className="problem" role="alert">{problem}</p>}
      </div>

      {board.canEdit && (
        <div className="actions">
          {page.kind === "sample" && <button type="button" className={weight} aria-expanded={open === "edit"} onClick={() => setOpen(open === "edit" ? null : "edit")}>Edit this page</button>}
          {page.kind !== "text" && <button type="button" className={page.hasUnseenEdit ? "button solid" : weight} disabled={isReading} onClick={() => run(read({ pageId, key }))}>Read again</button>}
          {page.kind !== "sample" && (page.problem !== null || page.kind === "text") && <button type="button" className="button" onClick={() => setOpen(open === "paste" ? null : "paste")}>Paste its words</button>}
          {isBad(page) && lines.length > 0 && <CopyButton text={() => lines.map((l) => correction(l, board.facts)).join("\n")}>Copy correction</CopyButton>}
          {!board.isSample && isBad(page) && (page.claimedBy
            ? <button type="button" className="quiet" onClick={() => run(take(null))}>{page.claimedBy} is fixing this. Undo</button>
            : <button type="button" className="quiet" onClick={() => setOpen(open === "claim" ? null : "claim")}>I will fix this</button>)}
          {lines.length > 0 && (
            <button type="button" className="quiet" onClick={() => run(Promise.all(shown.flatMap((l) => l.marks).map((m) => rule({ pageId, key, hitKey: m.key, out: true }))))}>
              {shown.length > 1 ? "These are not about this event" : "Not about this event"}
            </button>
          )}
          {page.ruledOutCount > 0 && <button type="button" className="quiet" onClick={() => run(resetRulings({ pageId, key }))}>Bring back {page.ruledOutCount} ignored</button>}
        </div>
      )}

      {open === "edit" && <EditPractice pageId={pageId} boardKey={key} onSaved={() => setOpen(null)} />}
      {open === "paste" && <PasteWords pageId={pageId} boardKey={key} onSaved={() => setOpen(null)} />}
      {open === "claim" && <Claim onClaim={(name) => { setOpen(null); run(take(name)); }} />}

      {page.readAt && page.kind !== "sample" && (
        <p className="read-at">{page.readVia === "pasted" ? "Pasted by hand" : "Read live with Firecrawl"} {ago(page.readAt, now)}</p>
      )}
    </li>
  );
}

function Correction({ line: { line, marks }, board }: { line: MarkedLine; board: Board }) {
  const parts = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start < at) continue;
    const certain = isCertain(mark);
    parts.push(line.slice(at, mark.start));
    parts.push(
      <span key={mark.start} className="swap">
        {certain ? <del>{line.slice(mark.start, mark.end)}</del> : <mark>{line.slice(mark.start, mark.end)}</mark>}
        {certain && <>{" "}<ins>{mark.replacement ?? `now ${say(mark.kind, board.facts)}`}</ins></>}
      </span>,
    );
    at = mark.end;
  }
  parts.push(line.slice(at));
  return <p className="quote">{parts}</p>;
}

/** Quotes the page, so a person can see what was matched and disagree with it. */
function Agrees({ page, board, isReading }: { page: Page; board: Board; isReading: boolean }) {
  if (page.verdict === "unread") return <p className="quote soft">{isReading ? "Opening it now." : "Nothing has been read from this page."}</p>;
  if (!page.check) return null;
  const quoted = KINDS.flatMap((k) => {
    const hit = page.check![k].verdict === "current" && page.check![k].hits.find((h) => h.status === "current");
    return hit ? [hit.line.slice(hit.start, hit.end)] : [];
  });
  const missing = KINDS.filter((k) => page.check![k].verdict === "silent" && (k !== "place" || board.facts.place !== ""));
  if (quoted.length === 0) return <p className="quote soft">{page.verdict === "ignored" ? "You said what this page gives is about something else." : "No date, start time or place recognised on this page."}</p>;
  return (
    <p className="quote soft">
      Says “{quoted.join("”, “")}”.
      {missing.length > 0 && ` Gives no ${missing.join(" or ")}.`}
    </p>
  );
}

function EditPractice({ pageId, boardKey, onSaved }: { pageId: Page["_id"]; boardKey: string; onSaved: () => void }) {
  const page = useQuery(api.pages.practice, { pageId });
  const save = useMutation(api.pages.editPractice);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (!page) return null;
  const body = draft ?? page.body;
  return (
    <form
      className="over"
      onSubmit={(e) => {
        e.preventDefault();
        save({ pageId, key: boardKey, body }).then(onSaved, (error: unknown) => setProblem(errorText(error)));
      }}
    >
      <label>
        What visitors see on this page
        <textarea autoFocus rows={6} maxLength={2_000} value={body} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <div className="actions">
        <button className="button solid">Save page</button>
        <span className="soft">This changes the page, not the board.</span>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}

function PasteWords({ pageId, boardKey, onSaved }: { pageId: Page["_id"]; boardKey: string; onSaved: () => void }) {
  const paste = useMutation(api.pages.paste);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="over"
      onSubmit={(e) => {
        e.preventDefault();
        paste({ pageId, key: boardKey, text }).then(onSaved, (error: unknown) => setProblem(errorText(error)));
      }}
    >
      <label>
        What the page says now
        <textarea autoFocus required rows={5} maxLength={20_000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="actions"><button className="button solid">Check these words</button></div>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}

function Claim({ onClaim }: { onClaim: (name: string) => void }) {
  const [name, setName] = useState(myName);
  return (
    <form
      className="over"
      onSubmit={(e) => {
        e.preventDefault();
        saveMyName(name.trim());
        onClaim(name.trim());
      }}
    >
      <label>
        Your name, so the others know
        <input autoFocus required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="actions"><button className="button solid">I will fix this</button></div>
    </form>
  );
}
