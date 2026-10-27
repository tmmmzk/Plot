import { expect, test } from "./fixtures";
import { works } from "./data";

test("watching an episode updates the work and home screens that were already loaded", async ({ page, api }) => {
  await api.keepPlaythroughs(works.seasons, 1);
  const season = await api.resetEntry(await api.entry(works.seasons, { season: 1 }), { status: "in_progress", progress: { value: 3 } });
  expect(season.progress.value).toBe(3);

  // Load the home and the work's detail first so their data is cached when the episode is recorded.
  await page.goto("/");
  await expect(page.getByRole("button", { name: new RegExp(`^${works.seasons}.*3 / 9`) }).first()).toBeVisible();
  await page.getByRole("region", { name: "진행 중" }).getByRole("button", { name: new RegExp(`^${works.seasons}(:|$)`) }).click();
  const card = (watched: number) => page.getByRole("region", { name: "시즌" }).getByRole("button", { name: `시즌 1: 진행 중 · 에피소드 ${watched} / 9` });
  await expect(card(3)).toBeVisible();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await card(3).click();
  await expect(page.getByRole("heading", { name: works.seasons, level: 1 })).toBeVisible();
  const watched = page.waitForResponse((response) =>
    response.request().method() === "POST" && response.url().includes("/episode-watches"));
  await page.getByRole("button", { name: "에피소드 4 에피소드 추적" }).click();
  // The tracking dialog adds a watch at the current time unless another is picked.
  const tracking = page.getByRole("dialog", { name: "에피소드 추적" });
  await tracking.getByRole("button", { name: "기록 추가" }).click();
  expect((await watched).status()).toBe(200);
  await expect(tracking.getByText("시청 1회")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tracking).toBeHidden();

  await page.goBack();
  await expect(card(4)).toBeVisible();
  await page.getByRole("navigation", { name: "라이브러리" }).getByRole("button", { name: "홈" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^${works.seasons}.*4 / 9`) }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});

for (const season of [1, 2]) {
  test(`season ${season} survives a direct visit and reload, then returns to the work @mobile`, async ({ page, api }) => {
    const entry = await api.entry(works.seasons);
    const workPath = `/tv/${encodeURIComponent(entry.item.slug)}`;
    const seasonPath = `${workPath}/season/${season}`;
    const heading = page.getByRole("heading", { name: works.seasons, level: 1 });
    await page.goto(seasonPath);
    await expect(heading).toBeVisible();
    await expect(page.getByRole("combobox", { name: "시즌 선택" })).toHaveValue(String(season));
    await expect(page.getByRole("heading", { name: "에피소드", exact: true })).toBeVisible();
    // This reload checks URL restoration, independently of the cache flow above.
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(page.getByRole("combobox", { name: "시즌 선택" })).toHaveValue(String(season));
    await page.getByRole("button", { name: "시즌 목록", exact: true }).click();
    await expect(page).toHaveURL(workPath);
    await expect(page.getByRole("region", { name: "시즌", exact: true })).toBeVisible();
    await page.goBack();
    await expect(heading).toBeVisible();
    await expect(page.getByRole("combobox", { name: "시즌 선택" })).toHaveValue(String(season));
    await page.goForward();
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
  const selector = page.getByRole("combobox", { name: "시즌 선택" });
  const lastEpisode = page.getByRole("button", { name: "에피소드 10 에피소드 추적" });
  await page.goto(`${path}1`);
  await expect(selector).toHaveValue("1");
  await expect(page.getByRole("button", { name: "이전 시즌", exact: true })).toBeDisabled();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await page.getByRole("button", { name: "다음 시즌", exact: true }).click();
  await expect(page).toHaveURL(`${path}2`);
  await expect(selector).toHaveValue("2");
  await expect(lastEpisode).toBeVisible();
  await expect(page.getByRole("button", { name: "다음 시즌", exact: true })).toBeDisabled();

  await selector.selectOption("1");
  await expect(page).toHaveURL(`${path}1`);
  await expect(selector).toHaveValue("1");
  await expect(lastEpisode).toHaveCount(0);
  await page.goBack();
  await expect(selector).toHaveValue("2");
  await expect(lastEpisode).toBeVisible();
  await page.goForward();
  await expect(selector).toHaveValue("1");
  await page.getByRole("button", { name: "다음 시즌", exact: true }).click();
  await expect(selector).toHaveValue("2");
  await page.getByRole("button", { name: "이전 시즌", exact: true }).click();
  await expect(selector).toHaveValue("1");
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});
