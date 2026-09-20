import type { AuthPoster, AuthPosterManifest, ManagedUser, ManagedUserCreate, ManagedUserUpdate } from "../types/auth";
import { apiFetch } from "./client";

export function listManagedUsers(): Promise<ManagedUser[]> { return apiFetch("/api/admin/users"); }
export function createManagedUser(payload: ManagedUserCreate): Promise<ManagedUser> {
  return apiFetch("/api/admin/users", { method: "POST", body: JSON.stringify(payload) });
}
export function updateManagedUser(userId: number, payload: ManagedUserUpdate): Promise<ManagedUser> {
  return apiFetch(`/api/admin/users/${userId}`, { method: "PATCH", body: JSON.stringify(payload) });
}
export function resetManagedUserPassword(userId: number, currentPassword: string, newPassword: string, resetSecurity: boolean): Promise<{ ok: boolean; security_reset: boolean }> {
  return apiFetch(`/api/admin/users/${userId}/reset-password`, {
    method: "POST", body: JSON.stringify({ current_password: currentPassword, new_password: newPassword, reset_security: resetSecurity })
  });
}
export function getAuthPosterManifest(): Promise<AuthPosterManifest> { return apiFetch("/api/auth/posters"); }
export function listAuthPosters(): Promise<AuthPoster[]> { return apiFetch("/api/admin/auth-posters"); }
export function searchAuthPosters(query: string, mediaType: "movie" | "tv" | ""): Promise<AuthPoster[]> {
  const params = new URLSearchParams({ query }); if (mediaType) params.set("media_type", mediaType);
  return apiFetch(`/api/admin/auth-posters/search?${params.toString()}`);
}
export function listRankedAuthPosters(): Promise<AuthPoster[]> { return apiFetch("/api/admin/auth-posters/ranking", {}, 60_000); }
export function updateAuthPosters(posters: AuthPoster[]): Promise<AuthPoster[]> {
  return apiFetch("/api/admin/auth-posters", {
    method: "PUT",
    body: JSON.stringify({ posters: posters.map(({ tmdb_id, media_type, title, year, poster_path }) => ({ tmdb_id, media_type, title, year, poster_path })) })
  }, 120_000);
}
