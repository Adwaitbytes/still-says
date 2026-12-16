import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../convex/_generated/api";
import { AddPage } from "./AddPage";
import { FoundInTheWild } from "./FoundInTheWild";
import { PageRow } from "./PageRow";
import { CopyButton } from "./parts/CopyButton";
import { Link } from "./parts/Link";
import { MoveStart } from "./parts/MoveStart";
import { Poster } from "./Poster";
import { ago, fixList, headline, isBad, subline, type Board } from "./words";

type Props = {
  boardId: string | null;
  boardKey: string | undefined;
  onOpen?: (name: string, canEdit: boolean) => void;
  onRestart?: () => void;
};

export function BoardView({ boardId, boardKey, onOpen, onRestart }: Props) {
  const board = useQuery(api.boards.get, boardId ? { boardId, key: boardKey } : "skip");
  const name = board?.name;
  const canEdit = board?.canEdit;
  useEffect(() => {
    if (name !== undefined && canEdit !== undefined) onOpen?.(name, canEdit);
  }, [name, canEdit, onOpen]);

  if (board === undefined) return <Loading />;
  if (board === null) {
    return (
      <main className="notice">
        <h1>This board is gone</h1>
        <p>Boards are deleted after 45 days without a change. Check the link, or make a new one.</p>
        <Link to="/new" className="button solid">Check my event</Link>
      </main>
    );
  }
  return <Wall board={board} boardKey={boardKey} onRestart={onRestart} />;
}

function Loading() {
  return (
    <main className="wall" aria-busy="true">
      <p className="hidden" role="status">Opening the board</p>
      <div className="poster-column"><div className="poster blank" /></div>
      <div className="pages"><div className="row blank" /><div className="row blank" /><div className="row blank" /></div>
    </main>
  );
}

function Wall({ board, boardKey, onRestart }: { board: Board; boardKey: string | undefined; onRestart?: () => void }) {
  const now = useNow();
  const anyBad = board.pages.some(isBad);
  return (
    <>
      <main className="wall">
        <Poster board={board} boardKey={boardKey} />
        <section className="pages" aria-label="Pages about this event">
          <div className="verdict" aria-live="polite">
            <h1>{headline(board)}</h1>
            <p>
              {board.isSample
                ? board.rev === 1
                  ? "When an event moves, some page always gets forgotten. Here is a made-up event with six practice pages. None of them is wrong, for now."
                  : "Now fix a page, then read it again. Nothing here can be ticked off by hand."
                : board.canEdit
                  ? "A page is cleared only when it has been read again and says the right thing."
                  : "You are looking at this board. Only people with the organiser link can change it."}
            </p>
            {board.rev > 1 && subline(board) !== "" && <p className="tally">{anyBad && "The others: "}{subline(board)}.</p>}
            {board.isSample && board.rev === 1 && board.canEdit && <MoveStart board={board} boardKey={boardKey!} />}
          </div>
          {board.pages.length === 0 && board.canEdit && (
            <p className="ideas">Start with the ticket page, the venue's listing, the group message, the poster text and any partner's newsletter. Those are the ones people forget.</p>
          )}
          <ul className="rows">
            {board.pages.map((page, i) => <PageRow key={page._id} page={page} board={board} boardKey={boardKey} now={now} index={i} />)}
          </ul>
          {board.canEdit && <AddPage board={board} boardKey={boardKey!} />}
          <div className="tools">
            {anyBad && <CopyButton text={() => fixList(board)}>Copy every correction</CopyButton>}
            {!board.isSample && <CopyButton text={() => `${location.origin}/b/${board._id}`}>Copy view-only link</CopyButton>}
            {board.canEdit && !board.isSample && <CopyButton text={() => `${location.origin}/b/${board._id}#key=${boardKey}`}>Copy organiser link</CopyButton>}
            {onRestart && board.rev > 1 && <button type="button" className="button" onClick={onRestart}>Start the practice again</button>}
          </div>
          {board.events.length > 0 && (
            <section className="log">
              <h2>What happened</h2>
              <ol>
                {board.events.map((e) => <li key={e._id}><span>{e.text}</span> <time dateTime={new Date(e.at).toISOString()}>{ago(e.at, now)}</time></li>)}
              </ol>
            </section>
          )}
        </section>
      </main>
      {board.isSample && <FoundInTheWild />}
    </>
  );
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
