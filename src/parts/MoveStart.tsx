import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { formatTime, fromMinutes, toMinutes } from "../../shared/clock";
import { errorText, type Board } from "../words";

/** The practice board's one-press version of changing the poster. */
export function MoveStart({ board, boardKey }: { board: Board; boardKey: string }) {
  const change = useMutation(api.boards.changeFacts);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const later = fromMinutes(toMinutes(board.facts.time) + 60);
  return (
    <div className="move">
      <button
        type="button"
        className="button solid big"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          change({ boardId: board._id, key: boardKey, expectedRev: board.rev, facts: { ...board.facts, time: later } })
            .catch((error: unknown) => setProblem(errorText(error)))
            .finally(() => setBusy(false));
        }}
      >
        Move the start to {formatTime(later)}
      </button>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}
