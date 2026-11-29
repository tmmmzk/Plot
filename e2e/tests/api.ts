import { expect, type APIRequestContext } from "@playwright/test";

import { password } from "./data";

/** A row of the library list: a record and the work it belongs to. */
export type Entry = {
  id: number;
  status: string;
  score: number | null;
  scope: { playthrough: number; season_number: number | null; parent_id: number | null };
  progress: { value: number; total: number | null };
  dates: { started: RecordDate | null; finished: RecordDate | null };
  item: {
    id: number;
    title: string;
    media_type: string;
    slug: string;
    classification: { automatic: string; override: string | null; effective: string };
  };
};
type RecordDate = { date: string | null; unknown: boolean };

/** A calendar event as the release-events feed returns it; only date-only ones carry `release_date`. */
export type ReleaseEvent = {
  item: { title: string };
  episode_number: number | null;
  precision: "date" | "datetime";
  release_date: string | null;
};

export type TrackingEvent = { id: number; kind: string; record: { id: number } };

export type ListSummary = { id: number; title: string; kind: "manual" | "smart" };

/** A home section as the preferences store it: a built-in shelf or one of the account's lists. */
export type HomeSection = { key: string; limit: number } | { key: "list"; list_id: number; limit: number };

export const defaultHomeSections: HomeSection[] = [
  { key: "in_progress", limit: 12 }, { key: "planned", limit: 12 }, { key: "recent", limit: 12 }
];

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

  /** Every record of the works with this title, seasons and earlier playthroughs included: the works are found by a
   * title search of the library's pages, then each work's rows are read. */
  async entries(title: string): Promise<Entry[]> {
    const works = new Set<number>();
    for (let offset: number | null = 0; offset !== null;) {
      const params = new URLSearchParams({ unit: "works", grouping: "none", q: title, limit: "200", offset: String(offset) });
      const response = await this.request.get(`/api/media/library/page?${params}`);
      expect(response.ok(), await response.text()).toBe(true);
      const page = await response.json() as { items: Entry[]; next_offset: number | null };
      for (const entry of page.items) if (entry.item.title === title) works.add(entry.item.id);
      offset = page.next_offset;
    }
    const entries: Entry[] = [];
    for (const mediaId of works) {
      const response = await this.request.get(`/api/media/library?media_id=${mediaId}`);
      expect(response.ok(), await response.text()).toBe(true);
      entries.push(...await response.json() as Entry[]);
    }
    return entries;
  }

  /** Old repetition counts live in backups, independently of the current record's playthrough. */
  async legacyRepeats(entry: Entry): Promise<number> {
    const response = await this.request.get("/api/auth/data/export");
    expect(response.ok()).toBe(true);
    const backup = await response.json() as {
      media: { ref: string; title: string; media_type: string }[];
      trackings: { media_ref: string; season_number: number | null; playthrough: number; repeats: number }[];
    };
    const media = backup.media.find((item) => item.title === entry.item.title && item.media_type === entry.item.media_type);
    const record = backup.trackings.find((item) => item.media_ref === media?.ref && item.season_number === entry.scope.season_number && item.playthrough === entry.scope.playthrough);
    if (!record) throw new Error(`Record ${entry.id} was missing from the backup`);
    return record.repeats;
  }

  /**
   * One record of a work: its own record (not a TV season's) unless `season` is given, for the latest
   * playthrough unless `playthrough` is given.
   */
  async entry(title: string, { playthrough, season = null }: { playthrough?: number; season?: number | null } = {}) {
    const [entry] = (await this.entries(title))
      .filter((item) => item.scope.season_number === season && (playthrough === undefined || item.scope.playthrough === playthrough))
      .sort((a, b) => b.scope.playthrough - a.scope.playthrough);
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
    const updated = (await response.json() as { library: Entry[] }).library.find((item) => item.id === entry.id);
    if (!updated) throw new Error(`Record ${entry.id} disappeared while it was reset`);
    return updated;
  }

  /** Sets the work's category; null returns it to the automatic one. */
  async resetCategory(entry: Pick<Entry, "id" | "item">, category: string | null) {
    const response = await this.request.patch(`/api/media/items/${entry.item.id}`, {
      data: { library_category_override: category },
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
    const updated = (await response.json() as { library: Entry[] }).library.find((item) => item.id === entry.id);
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
    return this.entry(title, { season });
  }

  /** Deletes the work's records a test added, a TV season's before its series', keeping the seeded ones: the first
   * playthroughs and, for TV, season 1. */
  async keepPlaythroughs(title: string, count: number) {
    const added = (await this.entries(title))
      .filter((item) => item.scope.playthrough > count || (item.scope.season_number ?? 1) !== 1)
      .sort((a, b) => Number(a.scope.season_number === null) - Number(b.scope.season_number === null));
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

  /** Puts the home back to the given sections, list sections included. */
  async resetHomeSections(sections: HomeSection[]) {
    const response = await this.request.patch("/api/auth/preferences", {
      data: { home_sections: sections },
      headers: { "X-CSRFToken": await csrfToken(this.request) }
    });
    expect(response.status(), await response.text()).toBe(200);
  }

  async lists(): Promise<ListSummary[]> {
    const response = await this.request.get("/api/media/lists");
    expect(response.ok()).toBe(true);
    return await response.json() as ListSummary[];
  }

  /** Deletes the account's lists with these titles, which an earlier run or retry may have left. */
  async deleteLists(titles: string[]) {
    for (const list of await this.lists()) {
      if (!titles.includes(list.title)) continue;
      const deleted = await this.request.delete(`/api/media/lists/${list.id}`, {
        headers: { "X-CSRFToken": await csrfToken(this.request) }
      });
      expect(deleted.status(), await deleted.text()).toBe(200);
    }
  }

  /** A manual list holding the works of these records, in order. */
  async createList(title: string, entries: Pick<Entry, "item">[] = []): Promise<number> {
    const headers = { "X-CSRFToken": await csrfToken(this.request) };
    const created = await this.request.post("/api/media/lists", { data: { title, description: "", kind: "manual" }, headers });
    expect(created.status(), await created.text()).toBe(200);
    const { id } = await created.json() as { id: number };
    for (const entry of entries) {
      const added = await this.request.post(`/api/media/lists/${id}/items/${entry.item.id}`, { headers });
      expect(added.status(), await added.text()).toBe(200);
    }
    return id;
  }

  /** A smart list holding what matches `conditions`, newest change first. */
  async createSmartList(title: string, conditions: Record<string, unknown>[]): Promise<number> {
    const headers = { "X-CSRFToken": await csrfToken(this.request) };
    const created = await this.request.post("/api/media/lists", { data: { title, description: "", kind: "smart" }, headers });
    expect(created.status(), await created.text()).toBe(200);
    const { id } = await created.json() as { id: number };
    const ruled = await this.request.patch(`/api/media/lists/${id}/rules`, { data: { rules: { sort: "recent", conditions } }, headers });
    expect(ruled.status(), await ruled.text()).toBe(200);
    return id;
  }

  async events(entry: Pick<Entry, "id" | "item">): Promise<TrackingEvent[]> {
    const response = await this.request.get(`/api/media/items/${entry.item.id}/events`);
    expect(response.ok()).toBe(true);
    return (await response.json() as TrackingEvent[]).filter((event) => event.record.id === entry.id);
  }
}

export function detailPath({ item }: Pick<Entry, "item">) {
  return `/${item.media_type}/${encodeURIComponent(item.slug)}`;
}

export function seasonPath({ item }: Pick<Entry, "item">, season: number) {
  return `/tv/${encodeURIComponent(item.slug)}/season/${season}`;
}
