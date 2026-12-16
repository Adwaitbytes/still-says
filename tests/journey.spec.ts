import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });

async function openPractice(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Change the time");
}

async function makeBoard(page: Page, name: string, date: string, time: string, place: string) {
  await page.goto("/new");
  await page.getByLabel("Event name").fill(name);
  await page.getByLabel("Date").fill(date);
  await page.getByLabel("Start time").fill(time);
  await page.getByLabel("Place (optional)").fill(place);
  await page.getByLabel("Time zone").selectOption({ label: "Asia/Kolkata" });
  await page.getByRole("button", { name: "Print the poster" }).dblclick();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Which pages mention this event?");
}

async function paste(page: Page, words: string, label: string) {
  await page.getByLabel(/Add a page|Try it on/).fill(words);
  await page.getByLabel("Name it (optional)").fill(label);
  await page.getByRole("button", { name: "Check these words" }).click();
  await expect(row(page, label)).toBeVisible();
}

async function change(page: Page, kind: "date" | "time" | "place", value: string) {
  await page.getByRole("button", { name: new RegExp(`Change the ${kind}`) }).click();
  await page.getByLabel(/^New /).fill(value);
  await page.getByRole("button", { name: "Paste over" }).click();
}

test("a stranger moves the event, fixes one page, and only the reread clears it", async ({ page, context }) => {
  const started = Date.now();
  await openPractice(page);
  await page.getByRole("button", { name: "Move the start to 7:30 PM" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("5 pages still say 6:30 PM");
  test.info().annotations.push({ type: "time to first result", description: `${Date.now() - started} ms` });
  await expect(row(page, "Livestream page")).toContainText("13:00 UTC 14:00 UTC");
  await expect(row(page, "Performer's newsletter")).toContainText("Does not say");

  const ticket = row(page, "Ticket page");
  await ticket.getByRole("button", { name: "Edit this page" }).click();
  const words = ticket.getByLabel("What visitors see on this page");
  await words.fill((await words.inputValue()).replace("6:30 PM", "7:30 PM"));
  await ticket.getByRole("button", { name: "Save page" }).click();
  await expect(ticket).toContainText("has changed since it was read");
  await expect(ticket).toContainText("Out of date");

  const visitor = await context.newPage();
  await visitor.goto((await ticket.getByRole("link", { name: "Open page" }).getAttribute("href"))!);
  await expect(visitor.getByText("7:30 PM – 9:30 PM")).toBeVisible();

  await ticket.getByRole("button", { name: "Read again" }).click();
  await expect(ticket).toContainText("Right");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("4 pages still say 6:30 PM");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("4 pages still say 6:30 PM");
});

test("fixing the date but not the weekday does not count as fixed", async ({ page }) => {
  await makeBoard(page, "Robotics open day", "2027-02-20", "10:00", "Block C, Lab 4");
  await paste(page, "Robotics open day, Saturday 20 February, 10 am, Block C Lab 4", "Poster text");
  await change(page, "date", "2027-02-21");
  await expect(row(page, "Poster text")).toContainText("Saturday 20 February Sunday 21 February");
  await paste(page, "Robotics open day, Saturday 21 February, 10 am", "Half fixed");
  await expect(row(page, "Half fixed")).toContainText("Contradicts itself");
});

test("a venue change finds every spelling and stays unsure about a shared name", async ({ page }) => {
  await makeBoard(page, "Blood donation camp", "2027-03-07", "09:00", "Nehru Hall, Gate 2");
  await paste(page, "Come to NEHRU HALL (gate 2) from 9 am", "Forwarded message");
  await paste(page, "We are at Nehru Hall on the 7th March", "Reminder");
  await change(page, "place", "Nehru Hall, Gate 5");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 page still says Nehru Hall, Gate 2");
  await expect(row(page, "Reminder")).toContainText("Not sure");
});

test("a time that was never announced gets a question, not an accusation", async ({ page }) => {
  await makeBoard(page, "Chess evening", "2027-04-02", "17:00", "");
  await paste(page, "Our quiz is at 8:15 pm every week", "Club page");
  const club = row(page, "Club page");
  await expect(club).toContainText("Not sure");
  await club.getByRole("button", { name: "Not about this event" }).click();
  await expect(club).toContainText("Ignored by you");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 page was ignored by hand");
  await club.getByRole("button", { name: "Bring back 1 ignored" }).click();
  await expect(club).toContainText("Not sure");
});

test("a second organiser sees changes live and cannot overwrite them from a stale tab", async ({ page, browser }) => {
  await makeBoard(page, "Night market", "2027-05-01", "18:00", "River ghat");
  await paste(page, "Night market, 6 pm, River ghat", "Town page");
  const key = await page.evaluate(() => Object.entries(JSON.parse(localStorage.getItem("still-says:keys")!) as Record<string, { key: string }>)[0]);
  const path = `/b/${key[0]}`;

  const other = await (await browser.newContext()).newPage();
  await other.goto(`${path}#key=${key[1].key}`);
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("Every page agrees");
  expect(new URL(other.url()).hash).toBe("");
  await other.getByRole("button", { name: /Change the time/ }).click();

  await change(page, "time", "19:00");
  await expect(other.getByRole("heading", { level: 1 })).toHaveText("1 page still says 6:00 PM");
  await other.getByLabel("New start time").fill("20:00");
  await other.getByRole("button", { name: "Paste over" }).click();
  await expect(other.getByRole("alert")).toContainText("Someone changed this");
  await expect(page.getByRole("button", { name: /Now 7:00 PM/ })).toBeVisible();

  const viewer = await (await browser.newContext()).newPage();
  await viewer.goto(path);
  await expect(viewer.getByText("Only people with the organiser link")).toBeVisible();
  await expect(viewer.getByRole("button", { name: /Change the/ })).toHaveCount(0);
});

test("a broken organiser link does not cost the organiser their access", async ({ page }) => {
  await makeBoard(page, "Tree walk", "2027-08-14", "07:00", "");
  const path = new URL(page.url()).pathname;
  await page.goto("/");
  await page.goto(`${path}#key=junk`);
  await expect(page.getByRole("button", { name: /Change the time/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /Change the time/ })).toBeVisible();
});

test("ruling out every page by hand never looks like fixing them", async ({ page }) => {
  await openPractice(page);
  await page.getByRole("button", { name: /Move the start/ }).click();
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("5 pages still say 6:30 PM");
  // Two pages also give a time that was never ours, 5 pm for volunteers and 4 pm for pottery, so each asks twice.
  for (const name of ["Ticket page", "City events calendar", "Livestream page", "Volunteer message", "Volunteer message", "Venue noticeboard", "Venue noticeboard"]) {
    const button = row(page, name).getByRole("button", { name: /not about this event/i });
    const before = await row(page, name).innerText();
    await button.click();
    await expect.poll(() => row(page, name).innerText()).not.toBe(before);
  }
  await expect(heading).toHaveText("5 pages were ignored by hand");
  await expect(page.locator(".row.current")).toHaveCount(0);
});

test("a page for a cancelled event or another room is never marked right", async ({ page }) => {
  await makeBoard(page, "Synth night", "2027-03-06", "18:30", "Kiln House, Studio 2");
  await paste(page, "Cancelled: Synth night, Sat 6 March, 6:30 PM, Kiln House Studio 2", "Venue site");
  await paste(page, "Synth night, Sat 6 March, 6:30 PM at Kiln House Studio 3", "Wrong room");
  await expect(row(page, "Venue site")).toContainText("Not sure");
  await expect(row(page, "Wrong room")).toContainText("Not sure");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 pages need a look");
});

test("a link that cannot be read says so and offers another way", async ({ page }) => {
  await makeBoard(page, "Open mic", "2027-06-05", "20:00", "");
  await page.getByLabel(/Add a page/).fill("http://192.168.1.4/menu");
  await page.getByRole("button", { name: "Read this page" }).click();
  await expect(page.getByRole("alert")).toContainText("not on the public web");
});

test("losing the connection is announced, and the board recovers", async ({ page }) => {
  let down = false;
  const drops: (() => void)[] = [];
  await page.routeWebSocket(/\/api\/.*sync/, (socket) => {
    if (down) return void socket.close();
    socket.connectToServer();
    drops.push(() => void socket.close());
  });
  await openPractice(page);
  const notice = page.getByText("No connection. What you see may be old.");
  await expect(notice).toHaveCount(0);
  down = true;
  drops.forEach((drop) => drop());
  await expect(notice).toBeVisible();
  down = false;
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole("button", { name: /Move the start/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("5 pages still say 6:30 PM");
});

test("the poster can be changed with the keyboard alone, and long text fits", async ({ page }) => {
  await makeBoard(page, "The Extraordinarily Long Annual Intercollegiate Electronics Exhibition", "2027-07-10", "11:00", "Ground floor, Department of Electronics and Communication Engineering");
  await page.getByRole("button", { name: /Change the time/ }).focus();
  await page.keyboard.press("Enter");
  await page.getByLabel("New start time").fill("12:00");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /Now 12:00 PM/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
