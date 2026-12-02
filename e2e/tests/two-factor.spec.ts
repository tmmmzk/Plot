import { createHmac } from "node:crypto";

import { expect, test } from "./fixtures";
import { password, twoFactorAccount } from "./data";
import { ko } from "../../frontend/src/i18n/ko";

// An account with an authenticator app is let in only after its code. If this breaks, nobody with one
// can sign in at all. Each code works once, so running this again within the same 30 seconds is refused.

test.use({ storageState: { cookies: [], origins: [] } });

/** The current RFC 6238 code for a base32 secret, as an authenticator app shows it. */
function authenticatorCode(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((char) => alphabet.indexOf(char).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0xf;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("signing in with an authenticator asks for its code after the password and lets the account in", async ({ page }) => {
  const menu = page.getByRole("button", { name: `${twoFactorAccount.email} 계정 메뉴` });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: ko.auth.login, level: 1 })).toBeVisible();
  await page.getByLabel(ko.auth.email).fill(twoFactorAccount.email);
  await page.getByLabel(ko.auth.password, { exact: true }).fill(password());
  await page.getByRole("button", { name: ko.auth.login, exact: true }).click();

  await expect(page.getByRole("heading", { name: ko.auth.twoFactorTitle, level: 1 })).toBeVisible();
  // The password alone opened nothing.
  expect((await page.request.get("/api/media/library?media_id=1")).status()).toBe(401);
  await expect(menu).toHaveCount(0);

  await page.getByLabel(ko.auth.code).fill(authenticatorCode(twoFactorAccount.secret));
  await page.getByRole("button", { name: ko.auth.confirm, exact: true }).click();
  await expect(menu).toBeVisible();
  // The session holds after the page loads again.
  await page.goto("/lists");
  await expect(page.getByRole("heading", { name: "리스트", level: 1 })).toBeVisible();
  await expect(menu).toBeVisible();
});
