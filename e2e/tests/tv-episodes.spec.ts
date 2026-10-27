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
  await expect(page.getByRole("heading", { name: `${works.seasons} · 시즌 1`, level: 1 })).toBeVisible();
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
