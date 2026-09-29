import { expect, type APIRequestContext } from "@playwright/test";

import { password } from "./data";

export type Entry = {
  id: number;
  title: string;
  media_type: string;
  slug: string;
  status: string;
  progress: number;
  total: number | null;
  score: number | null;
  repeats: number;
  playthrough: number;
  season_number: number | null;
  parent_entry_id: number | null;
  started_on: string | null;
  finished_on: string | null;
  library_category: string;
};

/** A calendar event as the release-events feed returns it; only date-only ones carry `release_date`. */
export type ReleaseEvent = {
  title: string;
  episode_number: number | null;
  precision: "date" | "datetime";
  release_date: string | null;
};

export type TrackingEvent = { id: number; entry_id: number; kind: string; payload: { field?: string } };

/** An empty `library_category` clears the user's choice, so the title follows its automatic category again. */
type EntryValues = Partial<Pick<Entry, "status" | "progress" | "score" | "repeats" | "finished_on" | "library_category">>;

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

  private async all(): Promise<Entry[]> {
    const response = await this.request.get("/api/media/library");
    expect(response.ok()).toBe(true);
    return await response.json() as Entry[];
  }

  async entries(title: string): Promise<Entry[]> {
    return (await this.all()).filter((item) => item.title === title);
  }

  /**
   * One record of a work: its own record (not a TV season's) unless `season` is given, for the latest
   * playthrough unless `playthrough` is given.
   */
  async entry(title: string, { playthrough, season = null }: { playthrough?: number; season?: number | null } = {}) {
    const [entry] = (await this.entries(title))
      .filter((item) => item.season_number === season && (playthrough === undefined || item.playthrough === playthrough))
      .sort((a, b) => b.playthrough - a.playthrough);
    if (!entry) throw new Error(`The account has no such record of "${title}"; check seed_e2e`);
    return entry;
  }

  /** Puts a record back to a known state, so a test never starts from what an earlier one saved. */
  async resetEntry(entry: Pick<Entry, "id">, values: EntryValues) {
    const response = await this.request.patch(`/api/media/library/${entry.id}`, {
      data: values,
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
    const updated = (await this.all()).find((item) => item.id === entry.id);
    if (!updated) throw new Error(`Record ${entry.id} disappeared while it was reset`);
    return updated;
  }

  /** Records another playthrough of a TV season the way the season screen does. */
  async addSeasonPlaythrough(title: string, season: number) {
    const parent = await this.entry(title);
    const response = await this.request.post(`/api/media/library/${parent.id}/seasons/${season}/trackings`, {
      data: { status: "planned" },
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
    return this.entry(title);
  }

  /** Deletes the work's playthroughs a test added (a TV one takes its season along), keeping the seeded ones. */
  async keepPlaythroughs(title: string, count: number) {
    const added = (await this.entries(title)).filter((item) => item.season_number === null && item.playthrough > count);
    for (const entry of added) {
      const response = await this.request.delete(`/api/media/library/${entry.id}`, {
        headers: { "X-CSRFToken": await csrfToken(this.request) }
      });
      expect(response.status(), await response.text()).toBe(200);
    }
  }

  /** The calendar's events from `start` up to `end` (YYYY-MM-DD), with days as a browser in `tz` sees them. */
  async releaseEvents(start: string, end: string, tz = "Asia/Seoul"): Promise<ReleaseEvent[]> {
    const response = await this.request.get(`/api/media/release-events?${new URLSearchParams({ start, end, tz })}`);
    expect(response.ok()).toBe(true);
    return (await response.json() as { events: ReleaseEvent[] }).events;
  }

  async events(entry: Pick<Entry, "id">): Promise<TrackingEvent[]> {
    const response = await this.request.get(`/api/media/library/${entry.id}/events`);
    expect(response.ok()).toBe(true);
    return await response.json() as TrackingEvent[];
  }
}

export function detailPath(entry: Pick<Entry, "media_type" | "slug">) {
  return `/${entry.media_type}/${encodeURIComponent(entry.slug)}`;
}

export function seasonPath(entry: Pick<Entry, "slug">, season: number) {
  return `/tv/${encodeURIComponent(entry.slug)}/season/${season}`;
}
