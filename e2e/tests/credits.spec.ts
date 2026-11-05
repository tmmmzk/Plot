import { ko } from "../../frontend/src/i18n/ko";
import { expect, test } from "./fixtures";
import { detailPath } from "./api";

test("stored character participation joins all received voices and distinguishes same-named characters", async ({ page, api }) => {
  const entry = await api.entry("바이올렛 에버가든");
  await page.goto(detailPath(entry));
  await expect(page.getByRole("heading", { name: ko.detail.credits.characters, exact: true })).toBeVisible();
  // The stored AniList credits are partial. Seeded works have no provider, so the rail ends with the
  // dialog's way in rather than the AniList link a real AniList work gets.
  const rail = page.getByRole("region", { name: ko.detail.credits.characters, exact: true });
  const cards = rail.getByTestId("credit-card");
  await expect(cards).toHaveCount(2);
  await expect(cards).toHaveText([new RegExp(ko.detail.credits.voices.replace("{name}", "Actor One").replace("{count}", "1")), new RegExp(ko.detail.credits.supporting)]);
  // Short of the whole list no count is shown, since the provider may have any number more.
  await expect(rail.getByRole("button", { name: ko.detail.credits.viewAll, exact: true })).toBeVisible();
  await expect(page.getByTestId("credit-count-character")).toHaveCount(0);
});

test("the person rail keeps every role and clearly marks series-level counts", async ({ page, api }) => {
  const entry = await api.entry("체르노빌");
  await page.goto(detailPath(entry));
  await expect(page.getByRole("heading", { name: ko.detail.credits.cast, exact: true })).toBeVisible();
  // The rail shows the first twelve and a way into the whole list.
  const rail = page.getByRole("region", { name: ko.detail.credits.cast, exact: true });
  await expect(rail.getByTestId("credit-card")).toHaveCount(12);
  await expect(rail.getByRole("button", { name: new RegExp("^" + ko.detail.credits.viewAll) })).toContainText(ko.detail.credits.count.replace("{count}", String("60")));
  const ada = rail.getByTestId("credit-card").filter({ hasText: "Ada Park" });
  await expect(ada).toHaveCount(1);
  await expect(ada).toContainText("연구원, 의사");
  await expect(rail).not.toContainText(ko.detail.credits.voiceActors);
});

test("the whole cast is read page by page, searched, and opens a detail in the same dialog", async ({ page, api }) => {
  const entry = await api.entry("체르노빌");
  await page.goto(detailPath(entry));
  await page.getByRole("region", { name: ko.detail.credits.cast, exact: true }).getByRole("button", { name: new RegExp("^" + ko.detail.credits.viewAll) }).click();
  const dialog = page.getByRole("dialog", { name: ko.detail.credits.cast, exact: true });
  const list = dialog.getByRole("list", { name: ko.detail.credits.cast, exact: true });
  const cards = list.getByRole("listitem");
  await expect(cards).toHaveCount(50);
  // Reaching the end of the list reads the next page.
  await cards.filter({ hasText: "Crew 50" }).scrollIntoViewIfNeeded();
  await expect(cards).toHaveCount(60);
  await expect(cards.filter({ hasText: "Crew 60" })).toHaveCount(1);

  await dialog.getByRole("searchbox", { name: ko.detail.credits.searchLabel.replace("{label}", ko.detail.credits.cast) }).fill("noah");
  await expect(cards).toHaveCount(1);
  const noah = list.getByRole("button", { name: /Noah Kim/ });
  await expect(noah).toContainText("기자");

  await noah.click();
  const detail = page.getByRole("dialog", { name: "Noah Kim" });
  await expect(detail.getByRole("button", { name: ko.common.dialogFrame.back })).toBeVisible();
  await detail.getByRole("button", { name: ko.common.dialogFrame.back }).click();
  // Back on the list, the search and its result are as they were, and focus is on the opened card.
  await expect(dialog.getByRole("searchbox", { name: ko.detail.credits.searchLabel.replace("{label}", ko.detail.credits.cast) })).toHaveValue("noah");
  await expect(noah).toBeFocused();
});
