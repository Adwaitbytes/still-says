import corpus from "../eval/meetups-fall-2026.json";
import { formatDate, formatTime } from "../shared/clock";
import { checkPage } from "../shared/facts";

const conflicts = corpus.pairs.flatMap((pair) => {
  const [date, time] = pair.eventPageSays.split(" ");
  const check = checkPage(pair.directorySays, [{ date, time, place: "" }], { tz: "UTC" });
  if (check.date.verdict === "current" && check.time.verdict === "current") return [];
  return [{ ...pair, page: `${formatDate(date).replace(/ \d{4}$/, "")}, ${formatTime(time)}` }];
});

/** Real published listings, checked in the browser by the same code the board uses. */
export function FoundInTheWild() {
  return (
    <section className="wild">
      <h2>We checked {corpus.pairs.length} real meetup listings. {conflicts.length} contradicted their own event page.</h2>
      <p>One public directory, compared on 16 December 2026 with the page each event links to. Open both and see.</p>
      <table>
        <thead><tr><th scope="col">City</th><th scope="col"><a href={corpus.directory} target="_blank" rel="noreferrer noopener">Directory</a> says</th><th scope="col">Event page says</th></tr></thead>
        <tbody>
          {conflicts.map((c) => (
            <tr key={c.city}>
              <th scope="row">{c.city}</th>
              <td>{c.directorySays}</td>
              <td><a href={c.eventPage} target="_blank" rel="noreferrer noopener">{c.page}</a></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="soft">Seoul is the subtle one: 1 November 2026 is a Sunday.</p>
    </section>
  );
}
