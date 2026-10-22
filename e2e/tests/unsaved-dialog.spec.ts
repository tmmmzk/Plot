import { expect, test } from "./fixtures";
import { detailPath } from "./api";
import { works } from "./data";

test("closing a changed record asks first, keeps the edit on cancel, and returns focus after closing", { tag: "@mobile" }, async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "planned", score: null });
  await page.goto(detailPath(entry));

  const opener = page.getByRole("button", { name: "최근 시청 기록 수정" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "기록 편집" });
  const score = dialog.getByRole("spinbutton", { name: "점수" });
  await score.fill("8");

  const confirm = page.getByRole("alertdialog", { name: "저장하지 않고 닫을까요?" });
  await page.keyboard.press("Escape");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "계속 편집" }).click();
  await expect(confirm).toBeHidden();
  await expect(score).toHaveValue("8");

  await dialog.getByRole("button", { name: "닫기" }).click();
  await confirm.getByRole("button", { name: "닫기" }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect((await api.entry(works.editable)).score).toBeNull();
});

test("closing an unchanged record does not ask", async ({ page, api }) => {
  const entry = await api.resetEntry(await api.entry(works.editable), { status: "planned", score: null });
  await page.goto(detailPath(entry));

  const opener = page.getByRole("button", { name: "최근 시청 기록 수정" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "기록 편집" });
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
});
