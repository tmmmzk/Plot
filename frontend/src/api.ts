import type {
  AddLibraryPayload,
  CatalogDetail,
  DataImportResult,
  EpisodeWatch,
  LibraryItem,
  MediaStructure,
  MediaType,
  LoginResult,
  ManagedUser,
  ManagedUserCreate,
  ManagedUserUpdate,
  Passkey,
  Provider,
  ProviderPatch,
  SearchResponse,
  SearchResult,
  TrackingEvent,
  TrackingPatch,
  SecurityStatus,
  TotpSetup,
  User,
  UserPreferences,
  UserPreferencesPatch
} from "./types";
import { authenticateWithPasskey, createPasskey } from "./passkeys";

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const requestTimeoutMs = 30_000;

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

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);

  if (unsafeMethods.has(method)) {
    await ensureCsrf();
    headers.set("X-CSRFToken", getCookie("csrftoken"));
  }

  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const timeoutController = options.signal ? null : new AbortController();
  const timeout = timeoutController ? window.setTimeout(() => timeoutController.abort(), requestTimeoutMs) : null;
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      method,
      headers,
      signal: options.signal ?? timeoutController?.signal,
      credentials: "include"
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("요청 시간이 초과되었습니다", 408);
    }
    throw new ApiError("서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요", 0);
  } finally {
    if (timeout !== null) {
      window.clearTimeout(timeout);
    }
  }

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    const text = await response.text();
    try {
      const payload = JSON.parse(text);
      message = payload.detail ?? (text || message);
    } catch {
      message = text || message;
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

export async function loginWithPasskey(): Promise<User> {
  const options = await apiFetch<Record<string, unknown>>("/api/auth/passkeys/login/options", { method: "POST" });
  const credential = await authenticateWithPasskey(options);
  return apiFetch<User>("/api/auth/passkeys/login", {
    method: "POST",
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

export function getSecurityStatus(): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>("/api/auth/security");
}

export function startTotpSetup(currentPassword: string): Promise<TotpSetup> {
  return apiFetch<TotpSetup>("/api/auth/security/totp/setup", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword })
  });
}

export function confirmTotpSetup(code: string): Promise<{ recovery_codes: string[] }> {
  return apiFetch<{ recovery_codes: string[] }>("/api/auth/security/totp/confirm", {
    method: "POST",
    body: JSON.stringify({ code })
  });
}

export function disableTotp(currentPassword: string, code: string): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>("/api/auth/security/totp/disable", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, code })
  });
}

export function regenerateRecoveryCodes(currentPassword: string, code: string): Promise<{ recovery_codes: string[] }> {
  return apiFetch<{ recovery_codes: string[] }>("/api/auth/security/totp/recovery-codes", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, code })
  });
}

export async function registerPasskey(currentPassword: string, name: string): Promise<Passkey> {
  const options = await apiFetch<Record<string, unknown>>("/api/auth/security/passkeys/register/options", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword })
  });
  const credential = await createPasskey(options);
  return apiFetch<Passkey>("/api/auth/security/passkeys/register", {
    method: "POST",
    body: JSON.stringify({ name, credential })
  });
}

export function deletePasskey(passkeyId: number, currentPassword: string): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>(`/api/auth/security/passkeys/${passkeyId}`, {
    method: "DELETE",
    body: JSON.stringify({ current_password: currentPassword })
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

export function listLibrary(): Promise<LibraryItem[]> {
  return apiFetch<LibraryItem[]>("/api/media/library");
}

export function getLibraryItem(entryId: number): Promise<LibraryItem> {
  return apiFetch<LibraryItem>(`/api/media/library/${entryId}`);
}

export function listMediaTrackings(mediaId: number): Promise<LibraryItem[]> {
  return apiFetch<LibraryItem[]>(`/api/media/items/${mediaId}/trackings`);
}

export function listMediaEvents(mediaId: number, limit = 100): Promise<TrackingEvent[]> {
  return apiFetch<TrackingEvent[]>(`/api/media/items/${mediaId}/events?limit=${limit}`);
}

export function deleteTrackingEvent(eventId: number): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/media/events/${eventId}`, { method: "DELETE" });
}

export function getLibraryStructure(entryId: number, group = ""): Promise<MediaStructure> {
  const params = new URLSearchParams();
  if (group) {
    params.set("group", group);
  }
  const suffix = params.size ? `?${params.toString()}` : "";
  return apiFetch<MediaStructure>(`/api/media/library/${entryId}/structure${suffix}`);
}

export function listEpisodeWatches(entryId: number, seasonNumber: number): Promise<EpisodeWatch[]> {
  return apiFetch<EpisodeWatch[]>(`/api/media/library/${entryId}/seasons/${seasonNumber}/episode-watches`);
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

export function searchMedia(query: string, mediaType: MediaType | ""): Promise<SearchResponse> {
  const params = new URLSearchParams({ query });
  if (mediaType) {
    params.set("media_type", mediaType);
  }
  return apiFetch<SearchResponse>(`/api/media/search?${params.toString()}`);
}

export function clearSearchCache(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/media/search/cache", { method: "DELETE" });
}

export function getCatalogDetail(result: Pick<SearchResult, "provider_key" | "provider_id" | "media_type">): Promise<CatalogDetail> {
  const params = new URLSearchParams({
    provider_key: result.provider_key,
    provider_id: result.provider_id,
    media_type: result.media_type
  });
  return apiFetch<CatalogDetail>(`/api/media/catalog/detail?${params.toString()}`);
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
