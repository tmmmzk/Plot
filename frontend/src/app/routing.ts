import { useCallback, useEffect, useState } from "react";
import { LIBRARY_SEARCH_MAX_LENGTH } from "../api/library";

import { emptyPreview, storedMediaType, unloadedCatalogFacts } from "../lib/mediaDefinitions";
import type { MediaCategory, SearchResult } from "../types/media";
import type { LibraryRecord } from "../types/library";
import { settingsTabFromPath, type SettingsTab } from "./settingsTabs";
import { t } from "../i18n";

export type CalendarView = "grid" | "list";
type NavigationOptions = { preserveScroll?: boolean };
export type Tool = "collage";

const tools = new Set<Tool>(["collage"]);

export type Screen =
  | { kind: "home" }
  | { kind: "setup" }
  | { kind: "not-found" }
  | { kind: "discover"; category: MediaCategory }
  /** query: the title search box's text, kept in the address so going back to the screen brings it back. */
  | { kind: "category"; category: MediaCategory; query?: string }
  | { kind: "detail"; entryId?: number; category?: MediaCategory; slug?: string }
  | { kind: "catalog"; result: SearchResult }
  | { kind: "season"; season: string; target: { kind: "library"; category: MediaCategory; slug: string } | { kind: "catalog"; result: SearchResult } }
  | { kind: "search"; query: string; category: MediaCategory | ""; page?: number }
  /** editRules is a one-off intent from in-app navigation and is not kept in the URL. */
  | { kind: "lists"; listId?: number; editRules?: boolean }
  | { kind: "calendar"; month?: string; view?: CalendarView }
  | { kind: "timeline" }
  | { kind: "stats" }
  /** Without a year, this year. */
  | { kind: "replay"; year?: number }
  /** Without a tool, the page that lists them. */
  | { kind: "tools"; tool?: Tool }
  | { kind: "settings"; tab: SettingsTab };

const mediaCategories = new Set<MediaCategory>(["movie", "tv", "anime", "manga", "game", "book"]);

function categoryFrom(value: string | undefined): MediaCategory | "" {
  return value && mediaCategories.has(value as MediaCategory) ? value as MediaCategory : "";
}

function positiveInteger(value: string | undefined) {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function decodeSegment(value: string | undefined) {
  if (!value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function titleSlug(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "") || "detail";
}

function legacyCatalogPath(result: SearchResult, season?: string) {
  const path = `/${result.media_type}/${encodeURIComponent(titleSlug(result.title))}`;
  return result.media_type === "tv" && season !== undefined
    ? `${path}/season/${encodeURIComponent(season)}`
    : path;
}

// What a link to a work needs: the category its address starts with, and its slug.
type WorkAddress = Pick<LibraryRecord["item"], "classification" | "slug">;

export function seasonScreenForItem(item: WorkAddress, season: string): Extract<Screen, { kind: "season" }> {
  return { kind: "season", season, target: { kind: "library", category: item.classification.effective, slug: item.slug } };
}

// A work's detail screen is named by its category and slug; a record ID only reaches it through old links.
export function detailScreenForItem(item: WorkAddress): Extract<Screen, { kind: "detail" }> {
  return {
    kind: "detail",
    category: item.classification.effective,
    slug: item.slug
  };
}

// A season record opens the separate season page.
export function detailScreenForRecord(
  item: WorkAddress & Pick<LibraryRecord["item"], "media_type">,
  seasonNumber: number | null
): Extract<Screen, { kind: "detail" | "season" }> {
  return item.media_type === "tv" && seasonNumber !== null
    ? seasonScreenForItem(item, String(seasonNumber))
    : detailScreenForItem(item);
}

type FlatResult = Partial<Record<"provider_key" | "provider_id" | "provider_name" | "external_url" | "poster_url" | "backdrop_url", string>>
  & { year?: number | null };

// A catalog result as history holds it. Earlier releases saved the provider's flat fields; they become the
// work summary the screen reads now, and anything else is left for the URL to describe. Before card
// previews, results carried the provider's facts instead; the screen fetches those now.
function savedResult(result: unknown): SearchResult | undefined {
  const saved = result as (Partial<SearchResult> & { catalog?: unknown }) | undefined;
  if (typeof saved?.source?.provider === "string" && typeof saved.images?.poster?.url === "string") {
    if (saved.preview) return saved as SearchResult;
    const { catalog: _facts, ...work } = saved;
    return { ...work, preview: emptyPreview } as SearchResult;
  }
  const flat = result as (FlatResult & Record<string, unknown>) | undefined;
  if (typeof flat?.provider_key !== "string" || typeof flat.provider_id !== "string") return undefined;
  const { provider_key, provider_id, provider_name: _name, external_url, poster_url, backdrop_url, year, catalog: _facts, ...rest } = flat;
  return {
    ...rest,
    release_year: year ?? null,
    source: { provider: provider_key, id: provider_id, url: external_url ?? "" },
    images: { poster: { url: poster_url ?? "" }, backdrop: { url: backdrop_url ?? "" } },
    preview: emptyPreview
  } as SearchResult;
}

function categoryScreen(category: MediaCategory, url: URL): Screen {
  const query = (url.searchParams.get("query") ?? "").trim().slice(0, LIBRARY_SEARCH_MAX_LENGTH);
  return query ? { kind: "category", category, query } : { kind: "category", category };
}

export function screenFromUrl(url: URL, historyState?: unknown): Screen {
  // Older history entries attached a season to the catalog screen.
  const state = historyState as { screen?: { kind: string; result?: unknown; season?: string; target?: { kind: string; result?: unknown } } } | null;
  const saved = state?.screen;
  const catalog = saved?.kind === "catalog" ? saved
    : saved?.kind === "season" && saved.target?.kind === "catalog" ? { result: saved.target.result, season: saved.season } : undefined;
  const result = catalog ? savedResult(catalog.result) : undefined;
  if (catalog && result) {
    const screen: Screen = result.media_type === "tv" && catalog.season !== undefined
      ? { kind: "season", season: catalog.season, target: { kind: "catalog", result } }
      : saved?.kind === "catalog" && result === saved.result ? saved as Extract<Screen, { kind: "catalog" }> : { kind: "catalog", result };
    const currentPath = url.pathname + url.search;
    if (currentPath === screenPath(screen) || currentPath === legacyCatalogPath(result, catalog.season)) {
      return screen;
    }
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 0 || (parts.length === 1 && (parts[0] === "login" || parts[0] === "register"))) {
    return { kind: "home" };
  }
  if (parts[0] === "setup" && parts.length === 1) return { kind: "setup" };
  if (parts[0] === "discover" && parts.length <= 2) {
    const type = categoryFrom(parts[1]);
    if (parts.length === 1 || type) return { kind: "discover", category: type || "movie" };
  }
  // The season list that was here is gone; its address opens the TV tab rather than a work called "series".
  if (parts[0] === "tv" && parts[1] === "series" && parts.length === 2) {
    return { kind: "category", category: "tv" };
  }
  if (parts[0] === "library" && parts[1] === "entry" && parts.length === 3) {
    const entryId = positiveInteger(parts[2]);
    if (entryId) return { kind: "detail", entryId };
  }
  if (parts[0] === "library" && parts.length <= 3) {
    const type = categoryFrom(parts[1]);
    const slug = decodeSegment(parts[2]);
    if (type && slug) return { kind: "detail", category: type, slug };
    if (type && parts.length === 2) return categoryScreen(type, url);
  }
  const seasonCategory = categoryFrom(parts[0]);
  if (seasonCategory && parts.length === 4 && parts[2] === "season" && parts[1] && parts[3]) {
    const slug = decodeSegment(parts[1]);
    const season = decodeSegment(parts[3]);
    if (slug && season) return { kind: "season", season, target: { kind: "library", category: seasonCategory, slug } };
  }
  if (parts[0] === "search" && parts.length === 1) {
    const page = Number(url.searchParams.get("page"));
    return {
      kind: "search",
      query: (url.searchParams.get("query") ?? "").trim(),
      category: categoryFrom(url.searchParams.get("type") ?? undefined),
      page: Number.isSafeInteger(page) && page > 1 && page <= 10000 ? page : 1
    };
  }
  if (parts[0] === "lists" && parts.length <= 2) {
    const listId = positiveInteger(parts[1]);
    if (parts.length === 2 && !listId) return { kind: "not-found" };
    return {
      kind: "lists",
      listId
    };
  }
  if (parts[0] === "calendar" && parts.length === 1) {
    const month = url.searchParams.get("month") ?? "";
    const view = url.searchParams.get("view") ?? "";
    return {
      kind: "calendar",
      month: /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) ? month : undefined,
      view: view === "grid" || view === "list" ? view : undefined
    };
  }
  if (parts[0] === "catalog" && (parts.length === 4 || parts.length === 5)) {
    const type = categoryFrom(parts[1]);
    const providerKey = decodeSegment(parts[2]);
    const providerId = decodeSegment(parts[3]);
    const pathTitle = parts.length === 5 ? decodeSegment(parts[4]) : undefined;
    if (parts.length === 5 && !pathTitle) return { kind: "not-found" };
    if (type && providerKey && providerId) {
      const parsedYear = Number(url.searchParams.get("year"));
      // The address carries a preview of the work until the screen fetches its details.
      const preview = {
        context_category: categoryFrom(url.searchParams.get("category") ?? undefined) || undefined,
        title: url.searchParams.get("title") || pathTitle?.replace(/-/g, " ") || t("app.titles.untitledWork"),
        original_title: null,
        media_type: storedMediaType(type),
        release_year: Number.isFinite(parsedYear) && parsedYear > 0 ? parsedYear : null,
        source: { provider: providerKey, id: providerId, url: url.searchParams.get("external") || "" },
        images: { poster: { url: url.searchParams.get("poster") || "" }, backdrop: { url: "" } },
        total: url.searchParams.has("total") && Number.isFinite(Number(url.searchParams.get("total")))
          ? Number(url.searchParams.get("total")) : null
      };
      const result: SearchResult = { ...preview, ...unloadedCatalogFacts(preview.media_type) };
      const season = type === "tv" ? url.searchParams.get("season") ?? undefined : undefined;
      return season !== undefined
        ? { kind: "season", season, target: { kind: "catalog", result } }
        : { kind: "catalog", result };
    }
  }
  const rootType = categoryFrom(parts[0]);
  if (rootType && parts.length <= 2) {
    const slug = decodeSegment(parts[1]);
    if (slug) return { kind: "detail", category: rootType, slug };
    if (parts.length === 1) return categoryScreen(rootType, url);
  }
  if (parts[0] === "stats" && parts.length === 1) return { kind: "stats" };
  if (parts[0] === "stats" && parts[1] === "replay" && parts.length <= 3) {
    if (parts.length === 2) return { kind: "replay" };
    const year = positiveInteger(parts[2]);
    // The server counts a year up to the day after it, which 9999 does not have.
    if (year && year <= 9998) return { kind: "replay", year };
  }
  if (parts[0] === "timeline" && parts.length === 1) return { kind: "timeline" };
  if (parts[0] === "tools" && parts.length === 1) return { kind: "tools" };
  if (parts[0] === "tools" && parts.length === 2 && tools.has(parts[1] as Tool)) return { kind: "tools", tool: parts[1] as Tool };
  if (parts[0] === "settings" && parts.length <= 2) {
    if (parts.length === 1) return { kind: "settings", tab: "account" };
    const tab = settingsTabFromPath(parts[1]);
    if (tab) return { kind: "settings", tab };
  }
  return { kind: "not-found" };
}

export function screenFromLocation(): Screen {
  return screenFromUrl(new URL(window.location.href), window.history.state);
}

export function screenPath(screen: Screen) {
  if (screen.kind === "home") return "/";
  if (screen.kind === "setup") return "/setup";
  if (screen.kind === "not-found") return "/404";
  if (screen.kind === "discover") return screen.category === "movie" ? "/discover" : `/discover/${screen.category}`;
  if (screen.kind === "category") return screen.query ? `/${screen.category}?${new URLSearchParams({ query: screen.query })}` : `/${screen.category}`;
  if (screen.kind === "detail") {
    if (screen.category && screen.slug) {
      return `/${screen.category}/${encodeURIComponent(screen.slug)}`;
    }
    return `/library/entry/${screen.entryId}`;
  }
  if (screen.kind === "stats") return "/stats";
  if (screen.kind === "replay") return screen.year ? `/stats/replay/${screen.year}` : "/stats/replay";
  if (screen.kind === "timeline") return "/timeline";
  if (screen.kind === "tools") return screen.tool ? `/tools/${screen.tool}` : "/tools";
  if (screen.kind === "lists") return screen.listId ? `/lists/${screen.listId}` : "/lists";
  if (screen.kind === "calendar") {
    const params = new URLSearchParams();
    if (screen.month) params.set("month", screen.month);
    if (screen.view) params.set("view", screen.view);
    return params.size ? `/calendar?${params.toString()}` : "/calendar";
  }
  if (screen.kind === "settings") return `/settings/${screen.tab}`;
  if (screen.kind === "search") {
    const params = new URLSearchParams({ query: screen.query });
    if (screen.category) params.set("type", screen.category);
    if (screen.page && screen.page > 1) {
      params.set("page", String(screen.page));
    }
    return `/search?${params.toString()}`;
  }
  if (screen.kind === "season") {
    return screen.target.kind === "library"
      ? `/${screen.target.category}/${encodeURIComponent(screen.target.slug)}/season/${encodeURIComponent(screen.season)}`
      : catalogPath(screen.target.result, screen.season);
  }
  return catalogPath(screen.result);
}

function catalogPath(result: SearchResult, season?: string) {
  const path = `/catalog/${result.media_type}/${encodeURIComponent(result.source.provider)}/${encodeURIComponent(result.source.id)}/${encodeURIComponent(titleSlug(result.title))}`;
  const params = new URLSearchParams({ title: result.title });
  const category = categoryFrom(result.context_category || result.classification?.automatic);
  if (category) params.set("category", category);
  if (result.images.poster.url) params.set("poster", result.images.poster.url);
  if (result.source.url) params.set("external", result.source.url);
  if (result.release_year !== null) params.set("year", String(result.release_year));
  if (result.total !== null) params.set("total", String(result.total));
  if (result.media_type === "tv" && season !== undefined) params.set("season", season);
  return `${path}?${params.toString()}`;
}

export type Navigate = (next: Screen, replace?: boolean, options?: NavigationOptions) => void;

export function useScreenNavigation() {
  const [screen, setScreen] = useState<Screen>(() => screenFromLocation());

  useEffect(() => {
    const onPopState = () => setScreen(screenFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback<Navigate>((next, replace = false, options) => {
    const method = replace ? "replaceState" : "pushState";
    window.history[method]({ screen: next }, "", screenPath(next));
    setScreen(next);
    if (!options?.preserveScroll) window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  return { navigate, screen };
}

export function isAuthPath(pathname: string) {
  return pathname === "/login" || pathname === "/register";
}

export function authModeFromPath(pathname: string) {
  return pathname === "/register" ? "register" as const : "login" as const;
}

export function authModeFromLocation() {
  return authModeFromPath(window.location.pathname);
}

export function publicRouteFromPath(pathname: string): { kind: "shared-list"; token: string } | null {
  const match = pathname.match(/^\/shared\/lists\/([^/]+)\/?$/);
  const token = decodeSegment(match?.[1]);
  return token ? { kind: "shared-list", token } : null;
}

export function navigateToAuth(mode: "login" | "register", replace = false) {
  const path = mode === "register" ? "/register" : "/login";
  window.history[replace ? "replaceState" : "pushState"]({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
