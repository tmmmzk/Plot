import type {
  AddLibraryPayload,
  AppBootstrap,
  AuthPoster,
  AuthPosterManifest,
  CatalogDetail,
  DataImportResult,
  EpisodeWatch,
  LibraryItem,
  LibraryStructuresResponse,
  LibrarySummary,
  MediaStructure,
  MediaType,
  LoginResult,
  ManagedUser,
  ManagedUserCreate,
  ManagedUserUpdate,
  NotificationChannel,
  NotificationChannelCreate,
  NotificationChannelPatch,
  NotificationRule,
  NotificationRuleCreate,
  NotificationRulePatch,
  Provider,
  ProviderPatch,
  ReleaseCalendar,
  ReleaseCalendarRefresh,
  SearchResponse,
  SearchResult,
  StatsActivity,
  TrackingEvent,
  TrackingPatch,
  User,
  UserPreferences,
  UserPreferencesPatch
} from "./types";
import { authenticateWithPasskey } from "./passkeys";

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const requestTimeoutMs = 30_000;
const libraryStructuresBatchSize = 100;

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function getCookie(name: string): string {
  const value = document.cookie
    .split("; ")
    .find((item) => item.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.split("=")[1]) : "";
}

async function ensureCsrf(): Promise<void> {
  if (!getCookie("csrftoken")) {
    const response = await fetch("/api/auth/csrf", { credentials: "include" });
    if (!response.ok || !getCookie("csrftoken")) {
      throw new ApiError("보안 토큰을 준비하지 못했습니다", response.status);
    }
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}, timeoutMs = requestTimeoutMs): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);

  if (unsafeMethods.has(method)) {
    await ensureCsrf();
    headers.set("X-CSRFToken", getCookie("csrftoken"));
  }

  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const requestController = new AbortController();
  let timedOut = false;
  const abortFromCaller = () => requestController.abort(options.signal?.reason);
  if (options.signal?.aborted) {
    abortFromCaller();
  } else {
    options.signal?.addEventListener("abort", abortFromCaller, { once: true });
  }
  const timeout = window.setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, timeoutMs);
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      method,
      headers,
      signal: requestController.signal,
      credentials: "include"
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      if (options.signal?.aborted && !timedOut) throw error;
      throw new ApiError("요청 시간이 초과되었습니다", 408);
    }
    throw new ApiError("서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요", 0);
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }

  if (!response.ok) {
    let message = response.status >= 500
      ? "서버에서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요"
      : response.status === 400
        ? "서버가 이 접속 주소를 허용하지 않았습니다. 서버의 호스트 설정을 확인해 주세요"
        : `${response.status} ${response.statusText}`;
    const text = await response.text();
    try {
      const payload = JSON.parse(text);
      if (typeof payload.detail === "string" && payload.detail.trim()) {
        message = payload.detail;
      }
    } catch {
      const looksLikeHtml = /<(?:!doctype|html|head|body)\b/i.test(text);
      if (text && !looksLikeHtml && text.length <= 500) message = text;
    }
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export function getMe(): Promise<User> {
  return apiFetch<User>("/api/auth/me");
}

export function getAppBootstrap(signal?: AbortSignal): Promise<AppBootstrap> {
  return apiFetch<AppBootstrap>("/api/bootstrap", { signal });
}

export function login(email: string, password: string): Promise<LoginResult> {
  return apiFetch<LoginResult>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password })
  });
}

export function completeTwoFactorLogin(code: string): Promise<User & { used_recovery_code: boolean }> {
  return apiFetch<User & { used_recovery_code: boolean }>("/api/auth/two-factor", {
    method: "POST",
    body: JSON.stringify({ code })
  });
}

export async function loginWithPasskey(signal?: AbortSignal): Promise<User> {
  const options = await apiFetch<Record<string, unknown>>("/api/auth/passkeys/login/options", { method: "POST", signal });
  const credential = await authenticateWithPasskey(options, signal);
  return apiFetch<User>("/api/auth/passkeys/login", {
    method: "POST",
    signal,
    body: JSON.stringify({ credential })
  });
}

export function register(username: string, email: string, password: string): Promise<User> {
  return apiFetch<User>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, email, password })
  });
}

export function logout(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
}

export function updateProfile(username: string, email: string): Promise<User> {
  return apiFetch<User>("/api/auth/profile", {
    method: "PATCH",
    body: JSON.stringify({ username, email })
  });
}

export function uploadAvatar(file: File): Promise<UserPreferences> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<UserPreferences>("/api/auth/avatar", { method: "POST", body });
}

export function deleteAvatar(): Promise<UserPreferences> {
  return apiFetch<UserPreferences>("/api/auth/avatar", { method: "DELETE" });
}

export function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword })
  });
}

export function listManagedUsers(): Promise<ManagedUser[]> {
  return apiFetch<ManagedUser[]>("/api/admin/users");
}

export function createManagedUser(payload: ManagedUserCreate): Promise<ManagedUser> {
  return apiFetch<ManagedUser>("/api/admin/users", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function updateManagedUser(userId: number, payload: ManagedUserUpdate): Promise<ManagedUser> {
  return apiFetch<ManagedUser>(`/api/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export function resetManagedUserPassword(
  userId: number,
  currentPassword: string,
  newPassword: string,
  resetSecurity: boolean
): Promise<{ ok: boolean; security_reset: boolean }> {
  return apiFetch<{ ok: boolean; security_reset: boolean }>(`/api/admin/users/${userId}/reset-password`, {
    method: "POST",
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
      reset_security: resetSecurity
    })
  });
}

export function getPreferences(): Promise<UserPreferences> {
  return apiFetch<UserPreferences>("/api/auth/preferences");
}

export function updatePreferences(patch: UserPreferencesPatch): Promise<UserPreferences> {
  return apiFetch<UserPreferences>("/api/auth/preferences", {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export async function exportUserData(): Promise<{ blob: Blob; filename: string }> {
  let response: Response;
  try {
    response = await fetch("/api/auth/data/export", { credentials: "include" });
  } catch {
    throw new ApiError("서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요", 0);
  }
  if (!response.ok) {
    throw new ApiError("데이터를 내보내지 못했습니다", response.status);
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? "plot-backup.json";
  return { blob: await response.blob(), filename };
}

export function importUserData(file: File): Promise<DataImportResult> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<DataImportResult>("/api/auth/data/import", { method: "POST", body });
}

export function listProviders(): Promise<Provider[]> {
  return apiFetch<Provider[]>("/api/providers");
}

export function updateProvider(providerKey: string, patch: ProviderPatch): Promise<Provider> {
  return apiFetch<Provider>(`/api/providers/${providerKey}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export function healthcheckProvider(providerKey: string): Promise<Provider> {
  return apiFetch<Provider>(`/api/providers/${providerKey}/healthcheck`, {
    method: "POST"
  });
}

export function getStatsActivity(): Promise<StatsActivity> {
  return apiFetch<StatsActivity>("/api/media/stats/activity");
}

export function listNotificationChannels(): Promise<NotificationChannel[]> {
  return apiFetch<NotificationChannel[]>("/api/notifications/channels");
}

export function createNotificationChannel(payload: NotificationChannelCreate): Promise<NotificationChannel> {
  return apiFetch<NotificationChannel>("/api/notifications/channels", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function updateNotificationChannel(channelId: number, patch: NotificationChannelPatch): Promise<NotificationChannel> {
  return apiFetch<NotificationChannel>(`/api/notifications/channels/${channelId}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export function deleteNotificationChannel(channelId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/notifications/channels/${channelId}`, { method: "DELETE" });
}

export function testNotificationChannel(channelId: number): Promise<NotificationChannel> {
  return apiFetch<NotificationChannel>(`/api/notifications/channels/${channelId}/test`, { method: "POST" }, 30_000);
}

export function listNotificationRules(): Promise<NotificationRule[]> {
  return apiFetch<NotificationRule[]>("/api/notifications/rules");
}

export function createNotificationRule(payload: NotificationRuleCreate): Promise<NotificationRule> {
  return apiFetch<NotificationRule>("/api/notifications/rules", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function updateNotificationRule(ruleId: number, patch: NotificationRulePatch): Promise<NotificationRule> {
  return apiFetch<NotificationRule>(`/api/notifications/rules/${ruleId}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export function deleteNotificationRule(ruleId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/notifications/rules/${ruleId}`, { method: "DELETE" });
}

export function getAuthPosterManifest(): Promise<AuthPosterManifest> {
  return apiFetch<AuthPosterManifest>("/api/auth/posters");
}

export function listAuthPosters(): Promise<AuthPoster[]> {
  return apiFetch<AuthPoster[]>("/api/admin/auth-posters");
}

export function searchAuthPosters(query: string, mediaType: "movie" | "tv" | ""): Promise<AuthPoster[]> {
  const params = new URLSearchParams({ query });
  if (mediaType) params.set("media_type", mediaType);
  return apiFetch<AuthPoster[]>(`/api/admin/auth-posters/search?${params.toString()}`);
}

export function listRankedAuthPosters(): Promise<AuthPoster[]> {
  return apiFetch<AuthPoster[]>("/api/admin/auth-posters/ranking", {}, 60_000);
}

export function updateAuthPosters(posters: AuthPoster[]): Promise<AuthPoster[]> {
  return apiFetch<AuthPoster[]>("/api/admin/auth-posters", {
    method: "PUT",
    body: JSON.stringify({
      posters: posters.map(({ tmdb_id, media_type, title, year, poster_path }) => ({
        tmdb_id,
        media_type,
        title,
        year,
        poster_path
      }))
    })
  }, 120_000);
}

export function listLibrary(signal?: AbortSignal): Promise<LibrarySummary[]> {
  return apiFetch<LibrarySummary[]>("/api/media/library", { signal });
}

export function getReleaseCalendar(start: string, end: string, signal?: AbortSignal): Promise<ReleaseCalendar> {
  const params = new URLSearchParams({ start, end });
  return apiFetch<ReleaseCalendar>(`/api/media/calendar?${params.toString()}`, { signal });
}

export function refreshReleaseCalendar(): Promise<ReleaseCalendarRefresh> {
  return apiFetch<ReleaseCalendarRefresh>("/api/media/calendar/refresh", { method: "POST" }, 60_000);
}

export function getLibraryItem(entryId: number, signal?: AbortSignal): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}`, { signal });
}

export function listMediaTrackings(mediaId: number, signal?: AbortSignal): Promise<LibraryItem[]> {
  return apiFetch<LibraryItem[]>(`/api/media/items/${mediaId}/trackings`, { signal });
}

export function listMediaEvents(mediaId: number, limit = 100, signal?: AbortSignal): Promise<TrackingEvent[]> {
  return apiFetch<TrackingEvent[]>(`/api/media/items/${mediaId}/events?limit=${limit}`, { signal });
}

export function deleteTrackingEvent(eventId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/media/events/${eventId}`, { method: "DELETE" });
}

export function getLibraryStructure(entryId: number, group = "", signal?: AbortSignal): Promise<MediaStructure> {
  const params = new URLSearchParams();
  if (group) {
    params.set("group", group);
  }
  const suffix = params.size ? `?${params.toString()}` : "";
  return apiFetch<MediaStructure>(`/api/media/library/${entryId}/structure${suffix}`, { signal });
}

export async function getLibraryStructures(entryIds: number[], signal?: AbortSignal): Promise<LibraryStructuresResponse> {
  const results: LibraryStructuresResponse["results"] = [];
  for (let offset = 0; offset < entryIds.length; offset += libraryStructuresBatchSize) {
    const batch = entryIds.slice(offset, offset + libraryStructuresBatchSize);
    const params = new URLSearchParams({ entry_ids: batch.join(",") });
    const response = await apiFetch<LibraryStructuresResponse>(
      `/api/media/library/structures?${params.toString()}`,
      { signal }
    );
    results.push(...response.results);
  }
  return { results };
}

export function listEpisodeWatches(entryId: number, seasonNumber: number, signal?: AbortSignal): Promise<EpisodeWatch[]> {
  return apiFetch<EpisodeWatch[]>(`/api/media/library/${entryId}/seasons/${seasonNumber}/episode-watches`, { signal });
}

export function createEpisodeWatch(
  entryId: number,
  seasonNumber: number,
  episodeNumber: number,
  providerEpisodeId: string,
  watchedAt: string
): Promise<EpisodeWatch> {
  return apiFetch<EpisodeWatch>(`/api/media/library/${entryId}/seasons/${seasonNumber}/episode-watches`, {
    method: "POST",
    body: JSON.stringify({
      episode_number: episodeNumber,
      provider_episode_id: providerEpisodeId,
      watched_at: watchedAt
    })
  });
}

export function updateEpisodeWatch(watchId: number, watchedAt: string | null): Promise<EpisodeWatch> {
  return apiFetch<EpisodeWatch>(`/api/media/episode-watches/${watchId}`, {
    method: "PATCH",
    body: JSON.stringify({ watched_at: watchedAt, watched_at_unknown: watchedAt === null })
  });
}

export function deleteEpisodeWatch(watchId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/media/episode-watches/${watchId}`, { method: "DELETE" });
}

export function refreshLibraryItem(entryId: number): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/refresh`, { method: "POST" });
}

export function searchMedia(query: string, mediaType: MediaType | "", signal?: AbortSignal): Promise<SearchResponse> {
  const params = new URLSearchParams({ query });
  if (mediaType) {
    params.set("media_type", mediaType);
  }
  return apiFetch<SearchResponse>(`/api/media/search?${params.toString()}`, { signal });
}

export function clearSearchCache(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/media/search/cache", { method: "DELETE" });
}

export function getCatalogDetail(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type">, signal?: AbortSignal): Promise<CatalogDetail> {
  const params = new URLSearchParams({
    provider_key: result.provider_key,
    provider_id: result.provider_id,
    media_type: result.media_type
  });
  return apiFetch<CatalogDetail>(`/api/media/catalog/detail?${params.toString()}`, { signal });
}

export function getCatalogStructure(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type">, signal?: AbortSignal): Promise<MediaStructure> {
  const params = new URLSearchParams({
    provider_key: result.provider_key,
    provider_id: result.provider_id,
    media_type: result.media_type
  });
  return apiFetch<MediaStructure>(`/api/media/catalog/structure?${params.toString()}`, { signal });
}

export function addToLibrary(result: AddLibraryPayload): Promise<LibraryItem> {
  return apiFetch<LibraryItem>("/api/media/library", {
    method: "POST",
    body: JSON.stringify(result)
  });
}

export function createLibraryTracking(entryId: number, patch: TrackingPatch): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/trackings`, {
    method: "POST",
    body: JSON.stringify(patch)
  });
}

export function createTVSeasonTracking(entryId: number, seasonNumber: number, patch: TrackingPatch): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/seasons/${seasonNumber}/trackings`, {
    method: "POST",
    body: JSON.stringify(patch)
  });
}

export function createMediaTracking(mediaId: number, patch: TrackingPatch): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/items/${mediaId}/trackings`, {
    method: "POST",
    body: JSON.stringify(patch)
  });
}

export function updateLibraryItem(entryId: number, patch: TrackingPatch): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export function deleteLibraryItem(entryId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/media/library/${entryId}`, {
    method: "DELETE"
  });
}

export function adjustLibraryProgress(entryId: number, delta: -1 | 1): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/progress`, {
    method: "POST",
    body: JSON.stringify({ delta })
  });
}
