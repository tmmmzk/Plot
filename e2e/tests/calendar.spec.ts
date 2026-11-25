import { ko } from "../../frontend/src/i18n/ko";
import { expect, test } from "./fixtures";
import { works } from "./data";
import type { PlotApi } from "./api";
import type { Page } from "@playwright/test";

// Every view of a release must agree on its day: the month grid, the list, the downloaded .ics, and
// the next-release line on cards and the detail screen. The server runs in Seoul. A date-only release
// keeps its day in any browser, while a timed one falls on the browser's own day.

/** YYYY-MM-DD `days` after the day `from` (YYYY-MM-DD). */
function addDays(from: string, days: number) {
  const day = new Date(`${from}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/**
 * Episode 12's day. The seed puts it three days after the day the stack was seeded, so the tests read
 * it back instead of counting from today, which may have moved on since.
 */
async function nextEpisodeDay(api: PlotApi) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const events = await api.releaseEvents(addDays(today, -7), addDays(today, 14));
  const episode = events.find((event) => event.item.title === works.airing && event.episode_number === 12);
  if (!episode?.release_date) throw new Error("Episode 12 is not within a week of today; reseed the stack");
  return episode.release_date;
}

/** One day of the month grid as the desktop layout shows it. */
function gridDay(page: Page, day: string) {
  return page.getByRole("gridcell")
    .filter({ has: page.locator(`time[datetime="${day}"]`), visible: true });
}

// A test below pauses the airing work, which takes its episodes off every view.
test.beforeEach(async ({ api }) => {
  await api.resetEntry(await api.entry(works.airing), { status: "in_progress", progress: { value: 9 } });
});

// Episodes 10 and 11 air at 14:30 and 15:30 UTC on 2026-02-28: both on the 28th in Los Angeles, but
// episode 11 is past midnight in Seoul. The date-only release is on 2026-03-01 everywhere.
const browsers = [
  {
    timezoneId: "Asia/Seoul",
    firstOfMarch: [`${works.released} · ${ko.calendar.release.byMediaType.movie}`, `${works.airing} · ${ko.calendar.event.episodes.replace("{season}", "").replace("{episodes}", "11")} · 00:30`],
    lastOfFebruary: [`${works.airing} · ${ko.calendar.event.episodes.replace("{season}", "").replace("{episodes}", "10")} · 23:30`],
    marchIcs: { release: true, episode11: true }
  },
  {
    timezoneId: "America/Los_Angeles",
    firstOfMarch: [`${works.released} · ${ko.calendar.release.byMediaType.movie}`],
    lastOfFebruary: [`${works.airing} · ${ko.calendar.event.episodes.replace("{season}", "").replace("{episodes}", "10")} · 06:30`, `${works.airing} · ${ko.calendar.event.episodes.replace("{season}", "").replace("{episodes}", "11")} · 07:30`],
    marchIcs: { release: true, episode11: false }
  }
];

for (const browser of browsers) {
  test.describe(`in a browser in ${browser.timezoneId}`, () => {
    test.use({ timezoneId: browser.timezoneId });

    test("releases land on their own days either side of a month's end", async ({ page }) => {
      await page.goto("/calendar?month=2026-03");
      const firstOfMarch = gridDay(page, "2026-03-01");
      for (const name of browser.firstOfMarch) await expect(firstOfMarch.getByRole("button", { name })).toBeVisible();
      await expect(firstOfMarch.getByRole("button")).toHaveCount(browser.firstOfMarch.length);

      await page.getByRole("button", { name: ko.calendar.screen.previousMonth }).click();
      await expect(page).toHaveURL(/month=2026-02/);
      const lastOfFebruary = gridDay(page, "2026-02-28");
      for (const name of browser.lastOfFebruary) await expect(lastOfFebruary.getByRole("button", { name })).toBeVisible();
      await expect(lastOfFebruary.getByRole("button")).toHaveCount(browser.lastOfFebruary.length);
      await expect(page.getByRole("button", { name: new RegExp(`^${works.released}`) })).toHaveCount(0);

      // The list groups by the same days, and its buttons name an event without the separator after the title.
      await page.goto("/calendar?month=2026-03&view=list");
      const listDay = page.getByTestId("calendar-day-2026-03-01");
      for (const name of browser.firstOfMarch) {
        await expect(listDay.getByRole("button", { name: name.replace(" · ", " ") })).toBeVisible();
      }
      await expect(listDay.getByRole("button")).toHaveCount(browser.firstOfMarch.length);
    });

    test("the downloaded .ics has the same days as the month on screen", async ({ page }) => {
      await page.goto("/calendar?month=2026-03");
      await expect(gridDay(page, "2026-03-01").getByRole("button")).toHaveCount(browser.firstOfMarch.length);
      await page.getByRole("button", { name: ko.calendar.subscription.title }).click();
      const downloading = page.waitForEvent("download");
      await page.getByRole("dialog", { name: ko.calendar.subscription.title }).getByRole("button", { name: ko.calendar.subscription.downloadLabel.replace("{month}", "2026-03") }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe("plot-2026-03.ics");

      const chunks: Buffer[] = [];
      for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
      // Undo line folding so each property sits on one line.
      const events = Buffer.concat(chunks).toString("utf-8").replace(/\r\n[ \t]/g, "").split("BEGIN:VEVENT").slice(1);
      const eventsFor = (summary: string) => events.filter((event) => event.includes(`\r\nSUMMARY:${summary}\r\n`));

      // A date-only release is a whole day, and a timed one keeps its instant.
      // The feed is worded by the server's own dictionary (apps/core/messages.py), for a Korean reader here.
      const [release] = eventsFor(`${works.released} · 개봉`);
      expect(release).toContain("\r\nDTSTART;VALUE=DATE:20260301\r\n");
      expect(release).toContain("\r\nDTEND;VALUE=DATE:20260302\r\n");
      const episode11 = eventsFor(`${works.airing} · EP 11`);
      expect(episode11).toHaveLength(browser.marchIcs.episode11 ? 1 : 0);
      if (browser.marchIcs.episode11) expect(episode11[0]).toContain("\r\nDTSTART:20260228T153000Z\r\n");
      expect(eventsFor(`${works.airing} · EP 10`)).toHaveLength(0);
    });

    test("the next episode has the same day on its card, its detail screen, and the calendar", async ({ page, api }) => {
      const day = await nextEpisodeDay(api);
      // The browser's clock stands on the day the stack was seeded, so the card counts three days to it.
      // At 20:00 in Seoul it is still that day in Los Angeles, early in the morning.
      await page.clock.setFixedTime(new Date(`${addDays(day, -3)}T20:00:00+09:00`));
      await page.goto("/");
      const card = page.getByRole("region", { name: ko.media.statuses.inProgress })
        .getByRole("button", { name: new RegExp(`^${works.airing}: .*, 다음 일정 에피소드 12 · 3일 후$`) });
      await expect(card).toBeVisible();

      await card.click();
      await expect(page.getByRole("heading", { name: works.airing, level: 1 })).toBeVisible();
      const nextRelease = page.getByRole("region", { name: ko.detail.nextRelease.heading });
      await expect(nextRelease).toContainText(ko.detail.structure.episode.replace("{number}", "12"));
      const when = nextRelease.getByText("3일 후");
      await expect(when).toBeVisible();
      // The page draws from the library row first and shifts once a work without a backdrop arrives.
      await expect(page.getByRole("button", { name: ko.detail.catalog.addToList })).toBeEnabled();
      await when.hover();
      await expect(page.getByRole("tooltip")).toHaveText(day);

      await page.goto(`/calendar?month=${day.slice(0, 7)}`);
      await expect(gridDay(page, day).getByRole("button", { name: `${works.airing} · ${ko.calendar.event.episodes.replace("{season}", "").replace("{episodes}", "12")}` })).toBeVisible();
    });
  });
}

test("dropping a work from its record takes its episodes off the calendar already loaded", async ({ page, api }) => {
  const day = await nextEpisodeDay(api);
  await page.goto(`/calendar?month=${day.slice(0, 7)}&view=list`);
  const episode = page.getByRole("button", { name: new RegExp(`^${works.airing} ${ko.calendar.event.episodes.replace("{season}", "").replace("{episodes}", "12")}`) });
  await expect(episode).toBeVisible();
  // A reload would refill every cache and hide a calendar that was never refreshed, so mark the document.
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await episode.click();
  await expect(page.getByRole("heading", { name: works.airing, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) }).click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("combobox", { name: ko.tracking.form.status }).selectOption({ label: ko.media.statuses.dropped });
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && /\/api\/media\/trackings\/\d+$/.test(response.url()));
  await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
  expect((await saved).status()).toBe(200);
  await expect(dialog).toBeHidden();

  await page.goBack();
  await expect(page.getByText(ko.calendar.screen.emptyMonth)).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^${works.airing}`) })).toHaveCount(0);
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});
