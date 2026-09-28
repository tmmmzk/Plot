import { expect, type APIRequestContext } from "@playwright/test";

import { password } from "./data";

export type Entry = {
  id: number;
  title: string;
  media_type: string;
  slug: string;
  status: string;
  score: number | null;
  playthrough: number;
  season_number: number | null;
};

async function csrfToken(request: APIRequestContext) {
  const { cookies } = await request.storageState();
  let token = cookies.find((cookie) => cookie.name === "csrftoken")?.value;
  if (!token) {
    await request.get("/api/auth/csrf");
    token = (await request.storageState()).cookies.find((cookie) => cookie.name === "csrftoken")?.value;
  }
  if (!token) throw new Error("The backend did not set a CSRF cookie");
  return token;
}

/** Signs `request` in the way the login form does, so its cookies can stand in for a browser session. */
export async function signIn(request: APIRequestContext, email: string) {
  const response = await request.post("/api/auth/login", {
    data: { email, password: password() },
    headers: { "X-CSRFToken": await csrfToken(request) }
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** Sets up and reads state through the app's own API, signed in as the test's account. */
export class PlotApi {
  constructor(private readonly request: APIRequestContext) {}

  /** The work's own record for its latest playthrough; TV season records share the title and are skipped. */
  async entry(title: string): Promise<Entry> {
    const response = await this.request.get("/api/media/library");
    expect(response.ok()).toBe(true);
    const [entry] = (await response.json() as Entry[])
      .filter((item) => item.title === title && item.season_number === null)
      .sort((a, b) => b.playthrough - a.playthrough);
    if (!entry) throw new Error(`The account does not track "${title}"; check seed_e2e`);
    return entry;
  }

  /** Puts a record back to a known state, so a test never starts from what an earlier one saved. */
  async resetEntry(title: string, values: Partial<Pick<Entry, "status" | "score">>) {
    const { id } = await this.entry(title);
    const response = await this.request.patch(`/api/media/library/${id}`, {
      data: values,
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
    return this.entry(title);
  }
}

export function detailPath(entry: Pick<Entry, "media_type" | "slug">) {
  return `/${entry.media_type}/${encodeURIComponent(entry.slug)}`;
}
