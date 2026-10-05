import { expect, type APIRequestContext } from "@playwright/test";

import { password } from "./data";

export type Entry = {
  id: number;
  media_id: number;
  title: string;
  media_type: string;
  slug: string;
  status: string;
  progress: number;
  total: number | null;
  score: number | null;
  playthrough: number;
  season_number: number | null;
  parent_entry_id: number | null;
  started_on: string | null;
  finished_on: string | null;
  classification: { automatic: string; override: string | null; effective: string };
};

/** A calendar event as the release-events feed returns it; only date-only ones carry `release_date`. */
export type ReleaseEvent = {
  title: string;
  episode_number: number | null;
  precision: "date" | "datetime";
  release_date: string | null;
};

export type TrackingEvent = { id: number; entry_id: number; kind: string; payload: { field?: string } };

/** A record's fields as its save request groups them; omitted ones keep their saved value. */
type RecordValues = {
  status?: string;
  progress?: { value?: number; total?: number | null };
  score?: number | null;
  dates?: { started?: { date: string } | { unknown: true } | null; finished?: { date: string } | { unknown: true } | null };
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

  private async all(): Promise<Entry[]> {
    const response = await this.request.get("/api/media/library");
    expect(response.ok()).toBe(true);
    return await response.json() as Entry[];
  }

  async entries(title: string): Promise<Entry[]> {
    return (await this.all()).filter((item) => item.title === title);
  }

  /** Old repetition counts live in backups, independently of the current record's playthrough. */
  async legacyRepeats(entry: Entry): Promise<number> {
    const response = await this.request.get("/api/auth/data/export");
    expect(response.ok()).toBe(true);
    const backup = await response.json() as {
      media: { ref: string; title: string; media_type: string }[];
      trackings: { media_ref: string; season_number: number | null; playthrough: number; repeats: number }[];
    };
    const media = backup.media.find((item) => item.title === entry.title && item.media_type === entry.media_type);
    const record = backup.trackings.find((item) => item.media_ref === media?.ref && item.season_number === entry.season_number && item.playthrough === entry.playthrough);
    if (!record) throw new Error(`Record ${entry.id} was missing from the backup`);
    return record.repeats;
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
  async resetEntry(entry: Pick<Entry, "id">, values: RecordValues) {
    const response = await this.request.patch(`/api/media/trackings/${entry.id}`, {
      data: values,
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
    const updated = (await this.all()).find((item) => item.id === entry.id);
    if (!updated) throw new Error(`Record ${entry.id} disappeared while it was reset`);
    return updated;
  }

  /** Sets the work's category; null returns it to the automatic one. */
  async resetCategory(entry: Pick<Entry, "id" | "media_id">, category: string | null) {
    const response = await this.request.patch(`/api/media/items/${entry.media_id}`, {
      data: { library_category_override: category },
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
    const updated = (await this.all()).find((item) => item.id === entry.id);
    if (!updated) throw new Error(`Record ${entry.id} disappeared while its work's category was reset`);
    return updated;
  }

  /** Records another playthrough of a TV season the way the season screen does. */
  async addSeasonPlaythrough(title: string, season: number) {
    const parent = await this.entry(title);
    const response = await this.request.post(`/api/media/trackings/${parent.id}/seasons/${season}`, {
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
      const response = await this.request.delete(`/api/media/trackings/${entry.id}`, {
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

  async events(entry: Pick<Entry, "id" | "media_id">): Promise<TrackingEvent[]> {
    const response = await this.request.get(`/api/media/items/${entry.media_id}/events`);
    expect(response.ok()).toBe(true);
    return (await response.json() as TrackingEvent[]).filter((event) => event.entry_id === entry.id);
  }
}

export function detailPath(entry: Pick<Entry, "media_type" | "slug">) {
  return `/${entry.media_type}/${encodeURIComponent(entry.slug)}`;
}

export function seasonPath(entry: Pick<Entry, "slug">, season: number) {
  return `/tv/${encodeURIComponent(entry.slug)}/season/${season}`;
}
