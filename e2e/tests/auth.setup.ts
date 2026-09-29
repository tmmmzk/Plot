import { test as setup } from "@playwright/test";

import { signIn } from "./api";
import { accounts, authFile, type AccountName } from "./data";

// One sign-in per account for the whole run: failed or repeated sign-ins count towards the login
// limit, and tests that need a fresh session (signing out) sign in on their own.
for (const name of Object.keys(accounts) as AccountName[]) {
  setup(`sign in as ${name}`, async ({ request }) => {
    await signIn(request, accounts[name].email);
    // Saved after the response, since Django replaces the CSRF token when it signs someone in.
    await request.storageState({ path: authFile(name) });
  });
}
