import { useMutation } from "convex/react";
import { useState } from "react";
import { api } from "../convex/_generated/api";
import { go, newKey, saveKey } from "./keys";
import { errorText } from "./words";

const zones = Intl.supportedValuesOf("timeZone");
// Browsers still list some zones under retired city names.
const RENAMED: Record<string, string> = { "Asia/Calcutta": "Asia/Kolkata", "Asia/Katmandu": "Asia/Kathmandu", "Asia/Rangoon": "Asia/Yangon", "Asia/Saigon": "Asia/Ho_Chi_Minh", "Europe/Kiev": "Europe/Kyiv" };
const zoneLabel = (zone: string) => (RENAMED[zone] ?? zone).replaceAll("_", " ");
const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zoneChoices = zones.includes(here) ? zones : [here, ...zones];

export function NewBoard() {
  const create = useMutation(api.boards.create);
  // One key per visit to this form, so pressing the button twice still makes one board.
  const [key] = useState(newKey);
  const [form, setForm] = useState({ name: "", date: "", time: "", place: "", tz: here });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [field]: e.target.value });

  async function submit() {
    setBusy(true);
    setProblem(null);
    try {
      const { name, tz, date, time, place } = form;
      const made = await create({ key, name, tz, facts: { date, time, place } });
      if (made.status === "busy") setProblem("Too many boards are being made right now. Try again in a few minutes.");
      else {
        saveKey(made.boardId, key, name.trim());
        go(`/b/${made.boardId}`);
      }
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="sheet">
      <h1>What should every page say?</h1>
      <p>Already changed something? Enter what was true <strong>before</strong>, then change it on the poster. That is how old wording is recognised for certain.</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label>Event name<input required maxLength={80} value={form.name} onChange={set("name")} /></label>
        <div className="pair">
          <label>Date<input required type="date" value={form.date} onChange={set("date")} /></label>
          <label>Start time<input required type="time" value={form.time} onChange={set("time")} /></label>
        </div>
        <label>Place (optional)<input maxLength={120} value={form.place} onChange={set("place")} placeholder="Building, room" /></label>
        <label>Time zone<select value={form.tz} onChange={set("tz")}>{zoneChoices.map((z) => <option key={z} value={z}>{zoneLabel(z)}</option>)}</select></label>
        <button className="button solid big" disabled={busy}>{busy ? "Printing" : "Print the poster"}</button>
        {problem && <p className="problem" role="alert">{problem}</p>}
      </form>
      <p className="soft">No account. This browser keeps the organiser key, and you can copy an organiser link for your team. Boards are deleted after 45 days without a change.</p>
    </main>
  );
}
