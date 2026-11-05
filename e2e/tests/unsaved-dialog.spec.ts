import { ko } from "../../frontend/src/i18n/ko";
import { expect, test } from "./fixtures";
import { detailPath } from "./api";
import { works } from "./data";

test("closing a changed record asks first, keeps the edit on cancel, and returns focus after closing", { tag: "@mobile" }, async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "planned", score: null });
  await page.goto(detailPath(entry));

  const opener = page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  const score = dialog.getByRole("spinbutton", { name: ko.tracking.form.score });
  await score.fill("8");

  const confirm = page.getByRole("alertdialog", { name: ko.common.dialogFrame.discardTitle });
  await page.keyboard.press("Escape");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: ko.common.dialogFrame.continueEditing }).click();
  await expect(confirm).toBeHidden();
  await expect(score).toHaveValue("8");

  await dialog.getByRole("button", { name: ko.common.dialogFrame.close }).click();
  await confirm.getByRole("button", { name: ko.common.dialogFrame.close }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect((await api.entry(works.editable)).score).toBeNull();
});

test("closing an unchanged record does not ask", async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "planned", score: null });
  await page.goto(detailPath(entry));

  const opener = page.getByRole("button", { name: ko.detail.records.editRecent.replace("{label}", ko.common.librarySelectors.watchRecords) });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: ko.tracking.edit.title });
  await dialog.getByRole("button", { name: ko.common.dialogFrame.close }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
});
