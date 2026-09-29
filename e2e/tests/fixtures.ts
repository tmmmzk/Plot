import { test as base } from "@playwright/test";

import { PlotApi } from "./api";

export { expect } from "@playwright/test";

export const test = base.extend<{ api: PlotApi }>({
  // The page may only talk to the app; anything else (a poster host, a font CDN) is cut off.
  context: async ({ context, baseURL }, use) => {
    const origin = new URL(baseURL ?? "").origin;
    await context.route((url) => url.origin !== origin && url.protocol.startsWith("http"), (route) => route.abort());
    await use(context);
  },
  api: async ({ request }, use) => {
    await use(new PlotApi(request));
  }
});
