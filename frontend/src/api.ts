import type {
  AddLibraryPayload,
  LibraryItem,
  MediaType,
  Provider,
  ProviderPatch,
  SearchResponse,
  SearchResult,
  TrackingPatch,
  User
} from "./types";

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function getCookie(name: string): string {
  const value = document.cookie
    .split("; ")
    .find((item) => item.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.split("=")[1]) : "";
}

async function ensureCsrf(): Promise<void> {
  if (!getCookie("csrftoken")) {
    await fetch("/api/auth/csrf", { credentials: "include" });
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);

  if (unsafeMethods.has(method)) {
    await ensureCsrf();
    headers.set("X-CSRFToken", getCookie("csrftoken"));
  }

  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "include"
  });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    const text = await response.text();
    try {
      const payload = JSON.parse(text);
      message = payload.detail ?? (text || message);
    } catch {
      message = text || message;
    }
    throw new Error(message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export function getMe(): Promise<User> {
  return apiFetch<User>("/api/auth/me");
}

export function login(username: string, password: string): Promise<User> {
  return apiFetch<User>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password })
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

export function searchMedia(query: string, mediaType: MediaType | ""): Promise<SearchResponse> {
  const params = new URLSearchParams({ query });
  if (mediaType) {
    params.set("media_type", mediaType);
  }
  return apiFetch<SearchResponse>(`/api/media/search?${params.toString()}`);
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
