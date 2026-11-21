import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { defaultHomeSections } from "./api";
import { authFile, emptyAccountList, works } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

// A list on the home shows the list's own works read-only, through the list screen's cache. These
// tests change the home, so they run as accounts the other tests do not read the home of.

const unread = "아직 안 읽은 만화";
const doomed = "지울 리스트";

async function addListToHome(page: Page, title: string) {
  await page.getByRole("button", { name: ko.home.screen.edit }).click();
  const dialog = page.getByRole("dialog", { name: ko.home.layout.title });
  await dialog.getByLabel(ko.home.layout.addSection).selectOption({ label: title });
  await dialog.getByRole("button", { name: ko.detail.catalog.add }).click();
  await expect(dialog.getByText(title, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: ko.common.artworkFocusStage.save }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("as an account with records", () => {
  test.use({ storageState: authFile("other") });

  test.beforeEach(async ({ api }) => {
    await api.resetHomeSections(defaultHomeSections);
    await api.deleteLists([unread, doomed]);
  });

  test("a smart list on the home lets go of a work once a quick + on the home finishes it", async ({ page, api }) => {
    await api.resetEntry(await api.entry(works.othersOnly), { status: "in_progress", progress: { value: 0 } });
    await api.createSmartList(unread, [{ field: "status", values: ["in_progress"] }, { field: "progress", min: 0, max: 50 }]);
    await page.goto("/");
    await addListToHome(page, unread);

    const section = page.getByRole("region", { name: unread });
    await expect(section.getByRole("button", { name: `${works.othersOnly} 상세 보기` })).toBeVisible();

    const adjusted = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/progress"));
    await page.getByRole("region", { name: ko.media.statuses.inProgress }).getByRole("button", { name: `${works.othersOnly} 진행량 1 증가` }).click();
    expect((await adjusted).status()).toBe(200);

    // Nothing is left to scroll, so the section keeps its heading over the empty notice.
    await expect(section).toHaveCount(0);
    await expect(page.getByRole("heading", { name: unread, level: 2 })).toBeVisible();
  });

  test("deleting a list takes its section off the home", async ({ page, api }) => {
    const listId = await api.createSmartList(doomed, [{ field: "status", values: ["completed", "in_progress"] }]);
    await api.resetHomeSections([...defaultHomeSections, { key: "list", list_id: listId, limit: 12 }]);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: doomed, level: 2 })).toBeVisible();

    await page.getByRole("navigation", { name: ko.app.nav.utility }).getByRole("button", { name: ko.app.nav.lists }).click();
    await page.getByRole("button", { name: new RegExp(`^${doomed}`) }).click();
    await page.getByRole("button", { name: ko.lists.view.delete }).click();
    await page.getByRole("dialog", { name: ko.lists.screen.deleteTitle }).getByRole("button", { name: ko.lists.view.delete }).click();
    await expect(page.getByRole("dialog", { name: ko.lists.screen.deleteTitle })).toHaveCount(0);

    await page.getByRole("navigation", { name: ko.app.nav.library }).getByRole("button", { name: ko.app.nav.home }).click();
    await expect(page.getByRole("heading", { name: ko.media.statuses.inProgress, level: 2 })).toBeVisible();
    await expect(page.getByRole("heading", { name: doomed })).toHaveCount(0);
  });
});

test.describe("as an account with an empty library", () => {
  test.use({ storageState: authFile("empty") });

  test("a list of works outside the library still shows under the empty library notice", async ({ page, api }) => {
    const seeded = (await api.lists()).find((list) => list.title === emptyAccountList.title);
    if (!seeded) throw new Error("The empty account has no seeded list; check seed_e2e");
    await api.resetHomeSections([...defaultHomeSections, { key: "list", list_id: seeded.id, limit: 12 }]);
    await page.goto("/");

    await expect(page.getByText(ko.library.empty.title)).toBeVisible();
    await expect(page.getByRole("region", { name: emptyAccountList.title })
      .getByRole("button", { name: `${emptyAccountList.work} 상세 보기` })).toBeVisible();
    await expect(page.getByRole("heading", { name: ko.media.statuses.inProgress })).toHaveCount(0);
  });
});
