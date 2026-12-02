import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { works } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

// Lists change from other screens than their own: a work's detail adds to them, and the list screen
// takes works out. Each change must reach the other screens' cached copies.

async function openMovie(page: Page, title: string) {
  await page.getByRole("navigation", { name: ko.app.nav.library }).getByRole("button", { name: new RegExp(`^${ko.media.categories.movie} \\d+$`) }).click();
  await page.getByRole("main").getByRole("button", { name: title }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

function openLists(page: Page) {
  return page.getByRole("navigation", { name: ko.app.nav.utility }).getByRole("button", { name: ko.app.nav.lists }).click();
}

test("a work added from its detail shows in the list already loaded, and taking it out there frees it in the detail", async ({ page, api }) => {
  const title = "주말에 볼 영화";
  const otherTitle = "여름에 볼 영화";
  await api.deleteLists([title, otherTitle]);
  const listId = await api.createList(title);
  const otherListId = await api.createList(otherTitle);
  const entry = await api.entry(works.editable);
  const card = page.getByRole("button", { name: new RegExp(`^${title}`) });
  const listed = page.getByRole("main").getByRole("listitem").filter({ hasText: works.editable });

  // Load the index and the list first, so both are cached when the work is added from its detail.
  await page.goto("/lists");
  await expect(card).toContainText(ko.lists.add.itemCount.replace("{count}", "0"));
  await card.click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText(ko.lists.view.noItems)).toBeVisible();
  await page.evaluate(() => { (window as Window & { e2eDocument?: boolean }).e2eDocument = true; });

  await openMovie(page, works.editable);
  await page.getByRole("button", { name: ko.detail.catalog.addToList }).click();
  const dialog = page.getByRole("dialog", { name: ko.detail.catalog.addToList });
  const option = dialog.getByRole("listitem").filter({ hasText: title });
  // The header's close button and the one under the lists have the same name; this is the one below.
  const close = dialog.getByRole("button", { name: ko.common.dialogFrame.close }).last();
  const added = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items/${entry.item.id}`);
  await option.getByRole("button", { name: ko.detail.catalog.add }).click();
  expect((await added).status()).toBe(200);
  await expect(option).toContainText(ko.lists.add.added);
  await expect(option.getByRole("button", { name: ko.lists.add.remove })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await openLists(page);
  await expect(card).toContainText(ko.lists.add.itemCount.replace("{count}", "1"));
  await card.click();
  await expect(listed).toBeVisible();

  // The first save of the works fails; the editor keeps the change, and saving again goes through.
  let failed = false;
  await page.route((url) => url.pathname === `/api/media/lists/${listId}/items`, async (route) => {
    if (route.request().method() !== "PUT" || failed) return route.fallback();
    failed = true;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "저장하지 못했습니다" }) });
  });
  await page.getByRole("button", { name: ko.lists.view.manage }).click();
  await page.getByRole("button", { name: ko.lists.items.remove.replace("{title}", works.editable) }).click();
  const save = page.getByRole("button", { name: ko.common.artworkFocusStage.save, exact: true });
  await save.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: ko.lists.items.remove.replace("{title}", works.editable) })).toHaveCount(0);
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PUT" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items`);
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText(ko.lists.view.noItems)).toBeVisible();

  await openMovie(page, works.editable);
  await page.getByRole("button", { name: ko.detail.catalog.addToList }).click();
  await expect(option.getByRole("button", { name: ko.detail.catalog.add })).toBeEnabled();

  // The dialog takes it out as well, and the index already loaded counts it gone. A refused removal puts it back.
  // The add lands first so the refusal below meets the removal.
  const readded = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items/${entry.item.id}`);
  await option.getByRole("button", { name: ko.detail.catalog.add }).click();
  expect((await readded).status()).toBe(200);
  let refused = false;
  await page.route((url) => url.pathname === `/api/media/lists/${listId}/items`, async (route) => {
    if (route.request().method() !== "DELETE" || refused) return route.fallback();
    refused = true;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "저장하지 못했습니다" }) });
  });
  await option.getByRole("button", { name: ko.lists.add.remove }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(option.getByRole("button", { name: ko.lists.add.remove })).toBeVisible();
  await expect(option).toContainText(ko.lists.add.added);
  const removed = page.waitForResponse((response) =>
    response.request().method() === "DELETE" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items`);
  await option.getByRole("button", { name: ko.lists.add.remove }).click();
  expect((await removed).status()).toBe(200);
  await expect(option.getByRole("button", { name: ko.detail.catalog.add })).toBeEnabled();
  await expect(option).not.toContainText(ko.lists.add.added);

  // A removal pressed while an add is still on its way, even after closing and reopening the dialog, waits for it,
  // so the work ends up out of the list as shown.
  await page.route((url) => url.pathname === `/api/media/lists/${listId}/items/${entry.item.id}`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  }, { times: 1 });
  const slowAdd = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items/${entry.item.id}`);
  await option.getByRole("button", { name: ko.detail.catalog.add }).click();
  await close.click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: ko.detail.catalog.addToList }).click();
  const queuedRemoval = page.waitForResponse((response) =>
    response.request().method() === "DELETE" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items`);
  await option.getByRole("button", { name: ko.lists.add.remove }).click();
  expect((await slowAdd).status()).toBe(200);
  expect((await queuedRemoval).status()).toBe(200);
  const memberships = await page.request.get(`/api/media/lists/memberships?media_id=${entry.item.id}`);
  expect(await memberships.json()).not.toContain(listId);
  await expect(option.getByRole("button", { name: ko.detail.catalog.add })).toBeEnabled();

  // Add, remove and add again while the first add is on its way and then refused: once the last one lands the
  // rows are read again, and show the work added as the server has it.
  let refusedAdd = false;
  await page.route((url) => url.pathname === `/api/media/lists/${listId}/items/${entry.item.id}`, async (route) => {
    if (refusedAdd) return route.fallback();
    refusedAdd = true;
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ detail: "저장하지 못했습니다" }) });
  });
  const lastAdd = page.waitForResponse((response) => response.request().method() === "POST" && response.status() === 200
    && new URL(response.url()).pathname === `/api/media/lists/${listId}/items/${entry.item.id}`);
  await option.getByRole("button", { name: ko.detail.catalog.add }).click();
  await option.getByRole("button", { name: ko.lists.add.remove }).click();
  await option.getByRole("button", { name: ko.detail.catalog.add }).click();
  await lastAdd;
  await expect(option).toContainText(ko.lists.add.added);
  const afterQueue = await page.request.get(`/api/media/lists/memberships?media_id=${entry.item.id}`);
  expect(await afterQueue.json()).toContain(listId);
  await close.click();
  await expect(dialog).toBeHidden();
  await openLists(page);
  await expect(card).toContainText(ko.lists.add.itemCount.replace("{count}", "1"));

  // Another list's change lands while this work's removal is still on its way, and the work's dialog opened again
  // still shows the removal until it lands.
  let releaseRemoval = () => {};
  const removalHeld = new Promise<void>((resolve) => { releaseRemoval = resolve; });
  await page.route((url) => url.pathname === `/api/media/lists/${listId}/items`, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    await removalHeld;
    await route.continue();
  }, { times: 1 });
  await openMovie(page, works.editable);
  await page.getByRole("button", { name: ko.detail.catalog.addToList }).click();
  await option.getByRole("button", { name: ko.lists.add.remove }).click();
  await close.click();
  await expect(dialog).toBeHidden();
  await openMovie(page, works.released);
  await page.getByRole("button", { name: ko.detail.catalog.addToList }).click();
  const otherOption = dialog.getByRole("listitem").filter({ hasText: otherTitle });
  const otherAdd = page.waitForResponse((response) => response.request().method() === "POST" && response.status() === 200
    && new URL(response.url()).pathname.startsWith(`/api/media/lists/${otherListId}/items/`));
  await otherOption.getByRole("button", { name: ko.detail.catalog.add }).click();
  await otherAdd;
  await expect(otherOption).toContainText(ko.lists.add.added);
  await close.click();
  await expect(dialog).toBeHidden();
  await openMovie(page, works.editable);
  await page.getByRole("button", { name: ko.detail.catalog.addToList }).click();
  await expect(option.getByRole("button", { name: ko.detail.catalog.add })).toBeVisible();
  const heldRemoval = page.waitForResponse((response) =>
    response.request().method() === "DELETE" && new URL(response.url()).pathname === `/api/media/lists/${listId}/items`);
  releaseRemoval();
  expect((await heldRemoval).status()).toBe(200);
  await expect(option.getByRole("button", { name: ko.detail.catalog.add })).toBeVisible();
  await close.click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => (window as Window & { e2eDocument?: boolean }).e2eDocument)).toBe(true);
});

test("a new list opens once its dialog closes, its edits save, and a deleted one goes back to an index without it", async ({ page, api }) => {
  const title = "새로 만든 리스트";
  const renamed = "이름을 바꾼 리스트";
  await api.deleteLists([title, renamed]);
  await page.goto("/lists");
  await page.getByRole("button", { name: ko.lists.metadata.create }).click();
  const create = page.getByRole("dialog", { name: ko.lists.metadata.create });
  await create.getByLabel(ko.lists.metadata.title).fill(title);
  await create.getByRole("button", { name: ko.detail.artwork.save }).click();
  await expect(create).toBeHidden();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/lists\/\d+$/);

  await page.getByRole("button", { name: ko.lists.view.edit, exact: true }).click();
  const edit = page.getByRole("dialog", { name: ko.lists.metadata.edit });
  await edit.getByLabel(ko.lists.metadata.title).fill(renamed);
  await edit.getByLabel(ko.lists.metadata.description).fill("주말 밤에");
  await edit.getByRole("button", { name: ko.detail.artwork.save }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole("heading", { name: renamed, level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: renamed, level: 1 })).toBeVisible();

  await page.getByRole("button", { name: ko.lists.view.delete, exact: true }).click();
  const remove = page.getByRole("dialog", { name: ko.lists.screen.deleteTitle });
  await remove.getByRole("button", { name: ko.lists.view.delete, exact: true }).click();
  await expect(remove).toBeHidden();
  await expect(page.getByRole("heading", { name: ko.lists.view.title, level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByRole("button", { name: new RegExp(`^${renamed}`) })).toHaveCount(0);
});
