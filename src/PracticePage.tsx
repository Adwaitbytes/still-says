import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import { practiceKey } from "./keys";
import { errorText } from "./words";

/** One practice page on its own, so anyone can check with their own eyes what the board claims it says. */
export function PracticePage({ pageId }: { pageId: string }) {
  const page = useQuery(api.pages.practice, { pageId });
  const save = useMutation(api.pages.editPractice);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (page === undefined) return <main className="visitor" aria-busy="true" />;
  if (page === null) return <main className="visitor"><p>This practice page is gone. Open the practice board to get new ones.</p></main>;
  const [title, ...rest] = page.body.split("\n");
  return (
    <main className="visitor">
      <p className="soft">{page.label}, practice page for a made-up event</p>
      {draft === null ? (
        <>
          <h1>{title}</h1>
          {rest.map((line, i) => <p key={i}>{line}</p>)}
          <button type="button" className="button" onClick={() => setDraft(page.body)}>Edit this page</button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save({ pageId: page._id, key: practiceKey(), body: draft }).then(() => setDraft(null), (error: unknown) => setProblem(errorText(error)));
          }}
        >
          <label>Page words<textarea autoFocus rows={8} maxLength={2_000} value={draft} onChange={(e) => setDraft(e.target.value)} /></label>
          <div className="actions">
            <button className="button solid">Save page</button>
            <button type="button" className="button" onClick={() => setDraft(null)}>Cancel</button>
          </div>
          {problem && <p className="problem" role="alert">{problem}</p>}
        </form>
      )}
    </main>
  );
}
