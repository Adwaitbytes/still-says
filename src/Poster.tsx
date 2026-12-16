import { useMutation } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "../convex/_generated/api";
import type { Facts, Kind } from "../shared/facts";
import { FitLine } from "./parts/FitLine";
import { breakLines, errorText, say, type Board } from "./words";

const ASK: Record<Kind, string> = { date: "New date", time: "New start time", place: "New place" };

type Draft = { kind: Kind; value: string; rev: number };

/** The event's poster. Changing a fact pastes a strip over the old one. */
export function Poster({ board, boardKey }: { board: Board; boardKey: string | undefined }) {
  const change = useMutation(api.boards.changeFacts);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { facts, original } = board;

  async function paste(next: Facts, expectedRev: number) {
    if (!boardKey || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await change({ boardId: board._id, key: boardKey, expectedRev, facts: next });
      if (result.status === "conflict") setProblem("Someone changed this while you were typing. The poster shows their version. Check it, then change it again.");
      setDraft(null);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft) void paste({ ...facts, [draft.kind]: draft.value }, draft.rev);
  };

  const fact = (kind: Kind) => {
    const moved = facts[kind] !== original[kind];
    const lines =
      kind === "place" ? breakLines(facts.place || "Add the place", 22) : [say(kind, facts)];
    const body = (
      <span key={facts[kind]} className={moved ? "strip" : "print"}>
        {lines.map((line, i) => <FitLine key={i} text={line} max={kind === "time" ? 230 : kind === "date" ? 58 : 76} />)}
      </span>
    );
    if (draft?.kind === kind) {
      return (
        <form className="over" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && setDraft(null)}>
          <label>
            {ASK[kind]}
            <input
              autoFocus
              required={kind !== "place"}
              type={kind === "place" ? "text" : kind}
              maxLength={120}
              value={draft.value}
              onChange={(e) => setDraft({ ...draft, value: e.target.value })}
            />
          </label>
          <div className="actions">
            <button className="button solid" disabled={busy}>{busy ? "Pasting" : "Paste over"}</button>
            <button type="button" className="button" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>
      );
    }
    return (
      <div className={`fact ${kind}`}>
        {board.canEdit ? (
          <button type="button" aria-label={`Change the ${kind}. Now ${say(kind, facts)}`} onClick={() => { setProblem(null); setDraft({ kind, value: facts[kind], rev: board.rev }); }}>
            {body}
          </button>
        ) : body}
        {moved && <span className="was">was {say(kind, original)}</span>}
      </div>
    );
  };

  return (
    <section className="poster-column" aria-label="What is true now">
      <div className="poster">
        <h2 aria-label={board.name}>{breakLines(board.name).map((line, i) => <FitLine key={i} text={line} max={150} />)}</h2>
        {fact("date")}
        {fact("time")}
        {fact("place")}
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {board.canEdit && !draft && <p className="poster-help">Press a line on the poster to change it.</p>}
    </section>
  );
}
