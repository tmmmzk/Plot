import type {
  AddLibraryPayload,
  AppBootstrap,
  AuthPoster,
  AuthPosterManifest,
  CatalogDetail,
  CharacterCredit,
  CharacterDetail,
  DataImportResult,
  DiscoverMediaType,
  DiscoverResponse,
  EpisodeWatch,
  LibraryItem,
  LibraryStructuresResponse,
  LibrarySummary,
  MediaList,
  MediaListSummary,
  MediaListWrite,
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
  SearchCategorySources,
  SearchResult,
  StatsActivity,
  Timeline,
  TrackingEvent,
  TrackingPatch,
  User,
  UserPreferences,
  UserPreferencesPatch
} from "../types";
import { authenticateWithPasskey } from "../lib/passkeys";
import type { ArtworkFocus } from "../lib/artwork";

import { ApiError, apiFetch } from "./client";

export function setListSharing(id: number, enabled: boolean): Promise<MediaList> {
  return apiFetch(`/api/media/lists/${id}/share`, { method: enabled ? "POST" : "DELETE" });
}

export { ApiError, apiFetch } from "./client";

const libraryStructuresBatchSize = 100;

export function getMe(): Promise<User> {
  return apiFetch<User>("/api/auth/me");
}

export function getAppBootstrap(signal?: AbortSignal): Promise<AppBootstrap> {
  return apiFetch<AppBootstrap>("/api/bootstrap", { signal, cache: "no-store" });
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

export function uploadHomeBackground(file: File): Promise<UserPreferences> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<UserPreferences>("/api/auth/home-background", { method: "POST", body });
}

export function deleteHomeBackground(): Promise<UserPreferences> {
  return apiFetch<UserPreferences>("/api/auth/home-background", { method: "DELETE" });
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

export function getSearchSourceOptions(signal?: AbortSignal): Promise<SearchCategorySources[]> {
  return apiFetch<SearchCategorySources[]>("/api/providers/search-sources", { signal });
}

export function updateProvider(providerKey: string, patch: ProviderPatch): Promise<Provider> {
  return apiFetch<Provider>(`/api/providers/${providerKey}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
}

export function getStatsActivity(): Promise<StatsActivity> {
  return apiFetch<StatsActivity>("/api/media/stats/activity");
}

export function getTimeline(signal?: AbortSignal): Promise<Timeline> {
  return apiFetch<Timeline>("/api/media/timeline", { signal });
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

export function listMediaLists(signal?: AbortSignal): Promise<MediaListSummary[]> {
  return apiFetch<MediaListSummary[]>("/api/media/lists", { signal });
}

export function listMediaListMemberships({ mediaId, mediaType, providerId, providerKey }: {
  mediaId?: number;
  mediaType?: string;
  providerId?: string;
  providerKey?: string;
}, signal?: AbortSignal): Promise<number[]> {
  const params = new URLSearchParams();
  if (mediaId !== undefined) params.set("media_id", String(mediaId));
  if (providerKey) params.set("provider_key", providerKey);
  if (providerId) params.set("provider_id", providerId);
  if (mediaType) params.set("media_type", mediaType);
  return apiFetch<number[]>(`/api/media/lists/memberships?${params.toString()}`, { signal });
}

export function getMediaList(listId: number, signal?: AbortSignal): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}`, { signal });
}

export function createMediaList(payload: MediaListWrite): Promise<MediaList> {
  return apiFetch<MediaList>("/api/media/lists", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function updateMediaList(listId: number, payload: MediaListWrite): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export function deleteMediaList(listId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/media/lists/${listId}`, { method: "DELETE" });
}

export function addLibraryMediaToList(listId: number, mediaId: number): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}/items/${mediaId}`, { method: "POST" });
}

export function addCatalogMediaToList(listId: number, result: SearchResult): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}/items`, {
    method: "POST",
    body: JSON.stringify({
      library_category: result.library_category ?? "",
      provider_key: result.provider_key,
      provider_id: result.provider_id,
      media_type: result.media_type,
      title: result.title,
      subtitle: result.subtitle,
      year: result.year,
      poster_url: result.poster_url,
      external_url: result.external_url,
      total: result.total,
      raw: result.raw
    })
  });
}

export function saveMediaListItems(listId: number, mediaIds: number[]): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}/items`, {
    method: "PUT",
    body: JSON.stringify({ media_ids: mediaIds })
  });
}

export function uploadMediaListCover(listId: number, file: File, focus: { x: number; y: number }): Promise<MediaList> {
  const body = new FormData();
  body.append("file", file);
  body.append("focus_x", String(focus.x));
  body.append("focus_y", String(focus.y));
  return apiFetch<MediaList>(`/api/media/lists/${listId}/cover`, { method: "POST", body });
}

export function updateMediaListCoverFocus(listId: number, focus: { x: number; y: number }): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}/cover/focus`, {
    method: "PATCH",
    body: JSON.stringify(focus)
  });
}

export function deleteMediaListCover(listId: number): Promise<MediaList> {
  return apiFetch<MediaList>(`/api/media/lists/${listId}/cover`, { method: "DELETE" });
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

export function uploadLibraryArtwork(
  entryId: number,
  kind: "poster" | "backdrop",
  file: File,
  focus?: ArtworkFocus
): Promise<LibraryItem> {
  const body = new FormData();
  body.append("file", file);
  if (kind === "backdrop" && focus) {
    body.append("focus_x", String(focus.x));
    body.append("focus_y", String(focus.y));
  }
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/artwork/${kind}`, { method: "POST", body });
}

export function updateLibraryBackdropFocus(entryId: number, focus: ArtworkFocus): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/artwork/backdrop/focus`, {
    method: "PATCH",
    body: JSON.stringify(focus)
  });
}

export function deleteLibraryArtwork(entryId: number, kind: "poster" | "backdrop"): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/artwork/${kind}`, { method: "DELETE" });
}

export function searchMedia(query: string, mediaType: MediaType | "", signal?: AbortSignal, page = 1): Promise<SearchResponse> {
  const params = new URLSearchParams({ query });
  if (page > 1) params.set("page", String(page));
  if (mediaType) {
    params.set("media_type", mediaType);
  }
  return apiFetch<SearchResponse>(`/api/media/search?${params.toString()}`, { signal });
}

export function getDiscover(mediaType: DiscoverMediaType, signal?: AbortSignal): Promise<DiscoverResponse> {
  const params = new URLSearchParams({ media_type: mediaType });
  return apiFetch<DiscoverResponse>(`/api/media/discover?${params.toString()}`, { signal });
}

export function clearSearchCache(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/media/search/cache", { method: "DELETE" });
}

export function getCatalogDetail(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type" | "poster_url">, signal?: AbortSignal): Promise<CatalogDetail> {
  const params = new URLSearchParams({
    provider_key: result.provider_key,
    provider_id: result.provider_id,
    media_type: result.media_type
  });
  if (result.poster_url) params.set("poster_url", result.poster_url);
  return apiFetch<CatalogDetail>(`/api/media/catalog/detail?${params.toString()}`, { signal });
}

export function getCharacterDetail(
  providerKey: string,
  mediaId: string,
  mediaType: string,
  character: CharacterCredit,
  signal?: AbortSignal
): Promise<CharacterDetail> {
  const params = new URLSearchParams({
    provider_key: providerKey,
    media_id: mediaId,
    media_type: mediaType,
    character_name: character.name
  });
  if (character.provider_id) params.set("entity_id", character.provider_id);
  if (character.role) params.set("role", character.role);
  if (character.credit_id) params.set("credit_id", character.credit_id);
  if (character.episode_count !== null) params.set("episode_count", String(character.episode_count));
  return apiFetch<CharacterDetail>(`/api/media/characters/detail?${params.toString()}`, { signal });
}

export function getCatalogStructure(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type">, signal?: AbortSignal, group = ""): Promise<MediaStructure> {
  const params = new URLSearchParams({
    provider_key: result.provider_key,
    provider_id: result.provider_id,
    media_type: result.media_type
  });
  if (group) params.set("group", group);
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

export function deleteLibraryItem(entryId: number): Promise<{ ok: boolean; deleted_entry_ids: number[] }> {
  return apiFetch<{ ok: boolean; deleted_entry_ids: number[] }>(`/api/media/library/${entryId}`, {
    method: "DELETE"
  });
}

export function adjustLibraryProgress(entryId: number, delta: -1 | 1): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}/progress`, {
    method: "POST",
    body: JSON.stringify({ delta })
  });
}

export function setNotificationEnabled(
  channelId: number,
  enabled: boolean,
  ruleId?: number,
  rulePatch?: NotificationRulePatch
): Promise<{ channel: NotificationChannel; rule: NotificationRule | null }> {
  return apiFetch(`/api/notifications/channels/${channelId}/enabled`, {
    method: "POST",
    body: JSON.stringify({ enabled, rule_id: ruleId ?? null, rule_patch: rulePatch })
  });
}
