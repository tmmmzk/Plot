import { apiErrorMessage, t, type Language } from "../i18n";

import type { DataImportResult, LoginResult, User } from "../types/auth";
import type { HomeSectionPreference, UserPreferences, UserPreferencesPatch } from "../types/preferences";
import { endSession } from "../lib/authSession";
import { authenticateWithPasskey, signalUnknownPasskey } from "../lib/passkeys";
import { ApiError, apiFetch } from "./client";

export function getMe(): Promise<User> { return apiFetch<User>("/api/auth/me"); }
export function login(email: string, password: string): Promise<LoginResult> {
  return apiFetch("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}
export function completeTwoFactorLogin(code: string): Promise<User & { used_recovery_code: boolean }> {
  return apiFetch("/api/auth/two-factor", { method: "POST", body: JSON.stringify({ code }) });
}
export async function loginWithPasskey(signal?: AbortSignal): Promise<User> {
  const options = await apiFetch<Record<string, unknown>>("/api/auth/passkeys/login/options", { method: "POST", signal });
  const credential = await authenticateWithPasskey(options, signal);
  try {
    return await apiFetch<User>("/api/auth/passkeys/login", { method: "POST", signal, body: JSON.stringify({ credential }) });
  } catch (error) {
    if (error instanceof ApiError && error.code === "unknown_passkey") signalUnknownPasskey(String(options.rpId), String(credential.rawId));
    throw error;
  }
}
export function register(username: string, email: string, password: string, language: Language): Promise<User> {
  return apiFetch("/api/auth/register", { method: "POST", body: JSON.stringify({ username, email, password, language }) });
}
export function logout(): Promise<{ ok: boolean }> { return apiFetch("/api/auth/logout", { method: "POST" }); }
export function updateProfile(username: string, email: string): Promise<User> {
  return apiFetch("/api/auth/profile", { method: "PATCH", body: JSON.stringify({ username, email }) });
}
export function uploadAvatar(file: File): Promise<UserPreferences> {
  const body = new FormData(); body.append("file", file);
  return apiFetch("/api/auth/avatar", { method: "POST", body });
}
export function deleteAvatar(): Promise<UserPreferences> { return apiFetch("/api/auth/avatar", { method: "DELETE" }); }
/** The home's background and sections, saved together or not at all. A file replaces the background, null removes it and
 * undefined keeps it; sections go only when given. */
export function saveHomeLayout(background: File | null | undefined, sections: HomeSectionPreference[] | null): Promise<UserPreferences> {
  const body = new FormData();
  body.append("background", background ? "replace" : background === null ? "remove" : "keep");
  if (background) body.append("file", background);
  if (sections) body.append("sections", JSON.stringify(sections));
  return apiFetch("/api/auth/home-layout", { method: "POST", body });
}
export function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
  return apiFetch("/api/auth/change-password", { method: "POST", body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) });
}
export function getPreferences(): Promise<UserPreferences> { return apiFetch("/api/auth/preferences"); }
export function updatePreferences(patch: UserPreferencesPatch): Promise<UserPreferences> {
  return apiFetch("/api/auth/preferences", { method: "PATCH", body: JSON.stringify(patch) });
}
export async function exportUserData(): Promise<{ blob: Blob; filename: string }> {
  let response: Response;
  try { response = await fetch("/api/auth/data/export", { credentials: "include" }); }
  catch { throw new ApiError(t("common.client.connectionFailed"), 0); }
  // Read past apiFetch for the file, so a session that ended is noticed here as there.
  if (response.status === 401) endSession();
  if (!response.ok) throw new ApiError(t("common.auth.exportFailed"), response.status);
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? "plot-backup.json";
  return { blob: await response.blob(), filename };
}
// The server's own limit, checked when a file is chosen so an oversized one is refused at once, even offline.
// Whether the file holds a Plot backup is the server's call.
const backupMaxMegabytes = 25;

export function backupFileSizeError(file: File) {
  if (file.size <= backupMaxMegabytes * 1024 * 1024) return undefined;
  return apiErrorMessage("backup_file_too_large", { max_mb: backupMaxMegabytes });
}

export function importUserData(file: File): Promise<DataImportResult> {
  const body = new FormData(); body.append("file", file);
  return apiFetch("/api/auth/data/import", { method: "POST", body });
}
