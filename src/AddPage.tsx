import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import { parseSource } from "../shared/source";
import { errorText, type Board } from "./words";

export function AddPage({ board, boardKey }: { board: Board; boardKey: string }) {
  const add = useMutation(api.pages.add);
  const [source, setSource] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kind = source.trim() === "" ? null : parseSource(source).kind;

  async function submit() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await add({ boardId: board._id, key: boardKey, label, source });
      if (result.status === "invalid") setProblem(result.why);
      else {
        setSource("");
        setLabel("");
      }
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="add" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="grow">
        {board.isSample
          ? board.canReadLinks ? "Try it on real words: paste any link or message with a date or time" : "Try it on real words: paste any message with a date or time"
          : board.canReadLinks ? "Add a page: paste its link, or the message people were sent" : "Add a page: paste the words it shows, or the message people were sent"}
        <textarea rows={source.includes("\n") || source.length > 90 ? 4 : 1} value={source} onChange={(e) => setSource(e.target.value)} placeholder={board.canReadLinks ? "https://… or “Doors 6:30 pm at …”" : "“Doors 6:30 pm at …”"} />
      </label>
      {kind && kind !== "invalid" && (
        <label>
          Name it (optional)
          <input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder={kind === "url" ? "Ticket page" : "Group message"} />
        </label>
      )}
      <button className="button solid" disabled={busy || source.trim() === ""}>{busy ? "Adding" : kind === "text" || (kind === null && !board.canReadLinks) ? "Check these words" : "Read this page"}</button>
      {kind === "url" && !board.canReadLinks && <p className="soft">Live reading is not set up on this copy yet. Paste the page's words instead.</p>}
      {kind === "text" && <p className="soft">Pasted words are checked once. Only a link can be read again.</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}
