import { expect, test } from "./fixtures";
import { accounts, password, readerWorks, works } from "./data";
import type { Page } from "@playwright/test";

// Signing out ends the server session, so this test signs in on its own instead of sharing one.
test.use({ storageState: { cookies: [], origins: [] } });

async function signInWithForm(page: Page, email: string) {
  await expect(page.getByRole("heading", { name: "로그인", level: 1 })).toBeVisible();
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호", { exact: true }).fill(password());
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page.getByRole("button", { name: `${email} 계정 메뉴` })).toBeVisible();
}

test("after signing out, the next account sees none of the previous account's works", async ({ page }) => {
  const library = page.getByRole("navigation", { name: "라이브러리" });
  await page.goto("/");
  await signInWithForm(page, accounts.reader.email);
  for (const title of readerWorks) await expect(page.getByText(title).first()).toBeVisible();
  await expect(library.getByRole("button", { name: "만화 0" })).toBeVisible();

  await page.getByRole("button", { name: `${accounts.reader.email} 계정 메뉴` }).click();
  await page.getByRole("button", { name: "로그아웃" }).click();
  await signInWithForm(page, accounts.other.email);

  await expect(page.getByText(works.othersOnly).first()).toBeVisible();
  await expect(library.getByRole("button", { name: "만화 1" })).toBeVisible();
  // Moving around inside the app must not bring the first account's data back from any cache.
  for (const category of ["영화", "TV", "도서"]) {
    await library.getByRole("button", { name: `${category} 0` }).click();
    await expect(page.getByRole("heading", { name: category, level: 1 })).toBeVisible();
    for (const title of readerWorks) await expect(page.getByText(title)).toHaveCount(0);
  }
  await expect(page.getByRole("button", { name: `${accounts.reader.email} 계정 메뉴` })).toHaveCount(0);
});
