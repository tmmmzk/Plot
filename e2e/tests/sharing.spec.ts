import type { Browser } from "@playwright/test";

import { expect, test } from "./fixtures";
import { works } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

// A shared list is the one screen someone without an account sees. Stopping the share must take it away.

/** A browser with no session, cut off from everything but the app like the test's own. */
async function signedOutPage(browser: Browser, origin: string) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  await context.route((url) => url.origin !== origin && url.protocol.startsWith("http"), (route) => route.abort());
  return { context, page: await context.newPage() };
}

test("someone signed out sees a shared list through its link until the share stops", async ({ page, api, browser, baseURL }) => {
  const title = "같이 볼 영화";
  await api.deleteLists([title]);
  const listId = await api.createList(title, [await api.entry(works.editable)]);

  await page.goto(`/lists/${listId}`);
  await page.getByRole("button", { name: ko.lists.view.share, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: ko.lists.share.title });
  await dialog.getByRole("button", { name: ko.lists.share.create }).click();
  const link = await dialog.getByRole("textbox", { name: ko.lists.share.link }).inputValue();
  expect(new URL(link).pathname).not.toBe(`/lists/${listId}`);

  const visitor = await signedOutPage(browser, new URL(baseURL ?? "").origin);
  try {
    await visitor.page.goto(link);
    await expect(visitor.page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
    await expect(visitor.page.getByRole("listitem").filter({ hasText: works.editable })).toBeVisible();
    await expect(visitor.page.getByRole("heading", { name: ko.auth.login })).toHaveCount(0);

    await dialog.getByRole("button", { name: ko.lists.share.stop }).click();
    const stop = page.getByRole("alertdialog", { name: ko.lists.share.stop });
    const stopped = page.waitForResponse((response) =>
      response.request().method() === "DELETE" && new URL(response.url()).pathname === `/api/media/lists/${listId}/share`);
    await stop.getByRole("button", { name: ko.lists.share.stop }).click();
    expect((await stopped).status()).toBe(200);
    await expect(dialog.getByRole("button", { name: ko.lists.share.create })).toBeVisible();

    // Opening the old link again finds nothing, and shows none of what it showed before.
    await visitor.page.goto(link);
    await expect(visitor.page.getByText(ko.lists.shared.failed)).toBeVisible();
    await expect(visitor.page.getByText(title)).toHaveCount(0);
    await expect(visitor.page.getByText(works.editable)).toHaveCount(0);
  } finally {
    await visitor.context.close();
  }
});
