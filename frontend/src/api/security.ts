import { apiFetch } from "./client";
import { authenticateWithPasskey, createPasskey } from "../lib/passkeys";
import type { Passkey, SecurityStatus, TotpSetup } from "../types/auth";

export function getSecurityStatus(): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>("/api/auth/security");
}

export function enterSecuritySudo(payload: { current_password?: string; code?: string }): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>("/api/auth/security/sudo", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function enterSecuritySudoWithPasskey(): Promise<SecurityStatus> {
  const options = await apiFetch<Record<string, unknown>>("/api/auth/security/sudo/passkeys/options", {
    method: "POST"
  });
  const credential = await authenticateWithPasskey(options);
  return apiFetch<SecurityStatus>("/api/auth/security/sudo/passkeys", {
    method: "POST",
    body: JSON.stringify({ credential })
  });
}

export function startTotpSetup(): Promise<TotpSetup> {
  return apiFetch<TotpSetup>("/api/auth/security/totp/setup", {
    method: "POST"
  });
}

export function confirmTotpSetup(code: string): Promise<{ recovery_codes: string[] }> {
  return apiFetch<{ recovery_codes: string[] }>("/api/auth/security/totp/confirm", {
    method: "POST",
    body: JSON.stringify({ code })
  });
}

export function disableTotp(): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>("/api/auth/security/totp/disable", {
    method: "POST"
  });
}

export function regenerateRecoveryCodes(): Promise<{ recovery_codes: string[] }> {
  return apiFetch<{ recovery_codes: string[] }>("/api/auth/security/totp/recovery-codes", {
    method: "POST"
  });
}

export async function registerPasskey(name: string): Promise<Passkey> {
  const options = await apiFetch<Record<string, unknown>>("/api/auth/security/passkeys/register/options", {
    method: "POST"
  });
  const credential = await createPasskey(options);
  return apiFetch<Passkey>("/api/auth/security/passkeys/register", {
    method: "POST",
    body: JSON.stringify({ name, credential })
  });
}

export function deletePasskey(passkeyId: number): Promise<SecurityStatus> {
  return apiFetch<SecurityStatus>(`/api/auth/security/passkeys/${passkeyId}`, {
    method: "DELETE"
  });
}
