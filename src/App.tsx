import { useConvexConnectionState, useMutation } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../convex/_generated/api";
import { BoardView } from "./BoardView";
import { go, practiceKey, savedBoards, saveKey, usePath } from "./keys";
import { NewBoard } from "./NewBoard";
import { PracticePage } from "./PracticePage";
import { Link } from "./parts/Link";
import { errorText } from "./words";

export default function App() {
  const path = usePath();
  const [, route, id] = path.split("/");
  if (route === "page" && id) return <PracticePage key={id} pageId={id} />;
  return (
    <>
      <Header />
      <Offline />
      {route === "b" && id ? <OwnBoard key={id} boardId={id} /> : route === "new" ? <NewBoard /> : <PracticeBoard />}
    </>
  );
}

function Header() {
  const boards = Object.entries(savedBoards());
  return (
    <header className="top">
      <Link to="/" className="wordmark">Still Says</Link>
      <nav aria-label="Boards">
        {boards.length > 0 && (
          <label className="switcher">
            <span className="hidden">Your events</span>
            <select value="" onChange={(e) => go(`/b/${e.target.value}`)}>
              <option value="" disabled>Events</option>
              {boards.map(([boardId, { name }]) => <option key={boardId} value={boardId}>{name}</option>)}
            </select>
          </label>
        )}
        <Link to="/new" className="button solid">Check my event</Link>
      </nav>
    </header>
  );
}

function Offline() {
  const { isWebSocketConnected, hasEverConnected, connectionRetries } = useConvexConnectionState();
  if (isWebSocketConnected || (!hasEverConnected && connectionRetries < 2)) return null;
  return <p className="offline" role="status">No connection. What you see may be old. Changes will go through when you are back.</p>;
}

const keyInLink = () => new URLSearchParams(location.hash.slice(1)).get("key") ?? undefined;

/** Opens an organiser link once, remembers its key, and takes the key out of the address bar. */
function OwnBoard({ boardId }: { boardId: string }) {
  const [boardKey, setBoardKey] = useState(() => keyInLink() ?? savedBoards()[boardId]?.key);
  useEffect(() => {
    // Pasting the organiser link over the view-only one changes only the hash, so the page does not reload.
    const onHash = () => setBoardKey((now) => keyInLink() ?? now);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const settle = useCallback((name: string, canEdit: boolean) => {
    const saved = savedBoards()[boardId]?.key;
    // Only a key the server accepted is kept. A broken link must not replace one that works.
    if (canEdit && boardKey) saveKey(boardId, boardKey, name);
    else if (saved && saved !== boardKey) setBoardKey(saved);
    if (location.hash) history.replaceState(null, "", location.pathname);
  }, [boardId, boardKey]);
  return <BoardView boardId={boardId} boardKey={boardKey} onOpen={settle} />;
}

function PracticeBoard() {
  const create = useMutation(api.boards.createSample);
  const [key, setKey] = useState(() => practiceKey());
  const [boardId, setBoardId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const restart = useCallback(() => {
    setBoardId(null);
    setKey(practiceKey(true));
  }, []);

  useEffect(() => {
    let current = true;
    create({ key }).then(
      (made) => {
        if (!current) return;
        if (made.status === "ok") setBoardId(made.boardId);
        else setProblem("Too many practice boards are being made right now. Try again in a few minutes.");
      },
      (error: unknown) => current && setProblem(errorText(error)),
    );
    return () => {
      current = false;
    };
  }, [create, key]);

  if (problem) return <main className="notice"><h1>The practice board did not open</h1><p>{problem}</p></main>;
  return <BoardView boardId={boardId} boardKey={key} onRestart={restart} />;
}
