import { ko } from "../../frontend/src/i18n/ko";
import { expect, test } from "./fixtures";
import { works } from "./data";

test("watching an episode updates the work and home screens that were already loaded", async ({ page, api }) => {
  await api.keepPlaythroughs(works.seasons, 1);
  const season = await api.resetEntry(await api.entry(works.seasons, { season: 1 }), { status: "in_progress", progress: { value: 3 } });
  expect(season.progress.value).toBe(3);

  // Load the home and the work's detail first so their data is cached when the episode is recorded.
  await page.goto("/");
  await expect(page.getByRole("button", { name: `${works.seasons}: 시즌 1 · 에피소드 3` }).first()).toBeVisible();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  // A season's card opens that season.
  await page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("button", { name: new RegExp(`^${works.seasons}: 시즌 1`) }).click();
  await expect(page.getByRole("heading", { name: works.seasons, level: 1 })).toBeVisible();
  const watched = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/episode-watches"));
  await page.getByRole("button", { name: ko.detail.structure.trackEpisode.replace("{title}", String("에피소드 4")) }).click();
  // The tracking dialog adds a watch at the current time unless another is picked.
  const tracking = page.getByRole("dialog", { name: ko.tracking.watch.title });
  await tracking.getByRole("button", { name: ko.detail.records.add }).click();
  expect((await watched).status()).toBe(200);
  await expect(tracking.getByText(ko.tracking.watch.count.replace("{count}", "1"))).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tracking).toBeHidden();

  await page.goBack();
  await expect(page.getByRole("button", { name: `${works.seasons}: 시즌 1 · 에피소드 4` }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});

for (const season of [1, 2]) {
  test(`season ${season} survives a direct visit and reload, then returns to the work @mobile`, async ({ page, api }) => {
    const entry = await api.entry(works.seasons);
    const workPath = `/tv/${encodeURIComponent(entry.item.slug)}`;
    const seasonPath = `${workPath}/season/${season}`;
    const heading = page.getByRole("heading", { name: works.seasons, level: 1 });
    await page.goto(workPath);
    await expect(heading).toBeVisible();
    await page.goto(seasonPath);
    await expect(heading).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp("^" + ko.detail.season.selection.replace("{label}", "").trimEnd()) })).toHaveText(ko.media.seasons.number.replace("{number}", String(season)));
    await expect(page.getByRole("heading", { name: ko.media.formats.episode, exact: true })).toBeVisible();
    // This reload checks URL restoration, independently of the cache flow above.
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp("^" + ko.detail.season.selection.replace("{label}", "").trimEnd()) })).toHaveText(ko.media.seasons.number.replace("{number}", String(season)));
    await page.goBack();
    await expect(page).toHaveURL(workPath);
    await expect(page.getByRole("region", { name: ko.media.formats.season, exact: true })).toBeVisible();
    await page.goForward();
    await expect(heading).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp("^" + ko.detail.season.selection.replace("{label}", "").trimEnd()) })).toHaveText(ko.media.seasons.number.replace("{number}", String(season)));
    await page.goBack();
    await expect(page.getByRole("heading", { name: works.seasons, level: 1 })).toBeVisible();
  });
}

test("an old season record link opens the season page at its canonical address", async ({ page, api }) => {
  const entry = await api.entry(works.seasons, { season: 1 });
  await page.goto(`/library/entry/${entry.id}`);
  await expect(page).toHaveURL(`/tv/${encodeURIComponent(entry.item.slug)}/season/1`);
  await expect(page.getByRole("heading", { name: works.seasons, level: 1 })).toBeVisible();
});

test("switching seasons changes the episodes and URL, and browser history keeps the selection @mobile", async ({ page, api }) => {
  const entry = await api.entry(works.seasons);
  const path = `/tv/${encodeURIComponent(entry.item.slug)}/season/`;
  const selector = page.getByRole("button", { name: new RegExp("^" + ko.detail.season.selection.replace("{label}", "").trimEnd()) });
  const selectSeason = async (number: number) => {
    await selector.click();
    await page.getByRole("dialog", { name: ko.detail.season.select }).getByRole("button", { name: ko.media.seasons.number.replace("{number}", String(number)), exact: true }).click();
  };
  const lastEpisode = page.getByRole("button", { name: ko.detail.structure.trackEpisode.replace("{title}", String("에피소드 10")) });
  await page.goto(`${path}1`);
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("1")));
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await selectSeason(2);
  await expect(page).toHaveURL(`${path}2`);
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("2")));
  await expect(lastEpisode).toBeVisible();

  await selectSeason(1);
  await expect(page).toHaveURL(`${path}1`);
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("1")));
  await expect(lastEpisode).toHaveCount(0);
  await page.goBack();
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("2")));
  await expect(lastEpisode).toBeVisible();
  await page.goForward();
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("1")));
  await selectSeason(2);
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("2")));
  await selectSeason(1);
  await expect(selector).toHaveText(ko.media.seasons.number.replace("{number}", String("1")));
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`season menu stays readable in ${colorScheme} mode without an input border @mobile`, async ({ page, api }) => {
    const entry = await api.entry(works.seasons);
    await page.emulateMedia({ colorScheme });
    await page.goto(`/tv/${encodeURIComponent(entry.item.slug)}/season/1`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    const trigger = page.getByRole("button", { name: ko.detail.season.selection.replace("{label}", ko.media.seasons.number.replace("{number}", "1")) });
    await expect(trigger).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(trigger).toHaveCSS("border-top-width", "0px");
    await expect(trigger).toHaveCSS("box-shadow", "none");
    await trigger.click();
    const menu = page.getByRole("dialog", { name: ko.detail.season.select });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("button", { name: ko.media.seasons.number.replace("{number}", String("1")), exact: true })).toHaveAttribute("aria-current", "page");
    const contrasts = await menu.evaluate((panel) => {
      const luminance = (color: string) => {
        const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return red * 0.2126 + green * 0.7152 + blue * 0.0722;
      };
      return Array.from(panel.querySelectorAll("button")).map((button) => {
        const style = getComputedStyle(button);
        const background = style.backgroundColor === "rgba(0, 0, 0, 0)" ? getComputedStyle(panel).backgroundColor : style.backgroundColor;
        const foreground = luminance(style.color);
        const surface = luminance(background);
        return (Math.max(foreground, surface) + 0.05) / (Math.min(foreground, surface) + 0.05);
      });
    });
    expect(contrasts).toHaveLength(2);
    for (const ratio of contrasts) expect(ratio).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}
