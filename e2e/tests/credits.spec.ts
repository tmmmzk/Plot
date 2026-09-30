import { expect, test } from "./fixtures";
import { detailPath } from "./api";

test("stored character participation joins all received voices and distinguishes same-named characters", async ({ page, api }) => {
  const entry = await api.entry("바이올렛 에버가든");
  await page.goto(detailPath(entry));
  await expect(page.getByRole("heading", { name: "캐릭터", exact: true })).toBeVisible();
  await expect(page.locator(".characterItem")).toHaveCount(2);
  await expect(page.locator(".characterItem").first()).toContainText("성우: Actor One 외 1명");
  await expect(page.locator(".characterItem").nth(1)).toContainText("조연");
  await expect(page.getByText("제공처에서 받은 일부 목록입니다.")).toBeVisible();
});

test("the person rail keeps every role and clearly marks series-level counts", async ({ page, api }) => {
  const entry = await api.entry("체르노빌");
  await page.goto(detailPath(entry));
  await expect(page.getByRole("heading", { name: "출연진", exact: true })).toBeVisible();
  await expect(page.locator(".characterItem")).toHaveCount(2);
  await expect(page.locator(".characterItem").first()).toContainText("Ada Park");
  await expect(page.locator(".characterItem").first()).toContainText("연구원, 의사");
  await expect(page.locator(".charactersSection")).not.toContainText("성우");
  await expect(page.getByText("시리즈 전체 출연진이며, 출연 회차도 시리즈 전체 기준입니다.")).toBeVisible();
  // A recording response replaces the detail cache. It must carry the same complete credits.
  await api.resetEntry(entry, { score: 7 });
  await page.reload();
  await expect(page.locator(".characterItem").first()).toContainText("연구원, 의사");
});
