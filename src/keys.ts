import { useSyncExternalStore } from "react";

/** Organiser keys live in this browser and in the organiser link's hash, which is never sent to a web server. */
const KEYS = "still-says:keys";
const PRACTICE = "still-says:practice-key";
const NAME = "still-says:my-name";

type Saved = Record<string, { key: string; name: string }>;

const memory = new Map<string, string>();
function load(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return memory.get(name) ?? null;
  }
}
function store(name: string, value: string) {
  try {
    localStorage.setItem(name, value);
  } catch {
    memory.set(name, value);
  }
}

export const newKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

export function savedBoards(): Saved {
  try {
    return JSON.parse(load(KEYS) ?? "{}") as Saved;
  } catch {
    return {};
  }
}
export function saveKey(boardId: string, key: string, name: string) {
  store(KEYS, JSON.stringify({ ...savedBoards(), [boardId]: { key, name } }));
}

export function practiceKey(fresh = false): string {
  const existing = load(PRACTICE);
  if (existing && !fresh) return existing;
  const key = newKey();
  store(PRACTICE, key);
  return key;
}

export const myName = () => load(NAME) ?? "";
export const saveMyName = (name: string) => store(NAME, name);

const listeners = new Set<() => void>();
export function go(path: string) {
  history.pushState(null, "", path);
  window.scrollTo(0, 0);
  listeners.forEach((l) => l());
}
export function usePath(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("popstate", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("popstate", listener);
      };
    },
    () => location.pathname,
  );
}
