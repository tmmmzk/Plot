import { apiErrorMessage, t } from "../i18n";
import { endSession } from "../lib/authSession";
import { CATALOG_CONTRACT } from "../types/catalog.generated";

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
export const requestTimeoutMs = 30_000;

export class ApiError extends Error {
  status: number;
  fields?: Record<string, string[]>;
  code?: string;
  /** The server is a newer release than this page, so loading the new page is the way forward. */
  outdated = false;

  constructor(message: string, status: number, fields?: Record<string, string[]>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

/** Whether a failed request was about this request field, to mark the input that holds it. */
export function isFieldError(error: unknown, field: string) {
  return error instanceof ApiError && Boolean(error.fields?.[field]);
}

function getCookie(name: string): string {
  const value = document.cookie.split("; ").find((item) => item.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.split("=")[1]) : "";
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

function validationFields(value: unknown): Record<string, string[]> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const fields: Record<string, string[]> = {};
  for (const [key, messages] of Object.entries(value)) {
    const normalized = (Array.isArray(messages) ? messages : [messages])
      .map((message) => typeof message === "string" ? message.trim() : "")
      .filter(Boolean);
    if (normalized.length) fields[key] = normalized;
  }
  return Object.keys(fields).length ? fields : undefined;
}

function errorPayload(payload: unknown): { fields?: Record<string, string[]>; message?: string } {
  if (!payload || typeof payload !== "object") return {};
  const detail = (payload as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) return { message: detail.trim() };
  if (Array.isArray(detail)) {
    const fields: Record<string, string[]> = {};
    for (const issue of detail) {
      if (!issue || typeof issue !== "object") continue;
      const location = (issue as { loc?: unknown }).loc;
      const message = (issue as { msg?: unknown }).msg;
      if (typeof message !== "string" || !message.trim()) continue;
      const field = Array.isArray(location)
        ? location.filter((part) => part !== "body").map(String).join(".") || "request"
        : "request";
      fields[field] = [...(fields[field] ?? []), message.trim()];
    }
    if (Object.keys(fields).length) return { fields, message: Object.values(fields).flat().join(" ") };
  }
  const fields = validationFields((payload as { errors?: unknown }).errors) ?? validationFields(payload);
  return fields ? { fields, message: Object.values(fields).flat().join(" ") } : {};
}

/** The code a refusal names (`ApiError` in the backend), the values its message takes and the field it is about. */
function errorCode(payload: unknown): { code?: string; params?: Record<string, string | number>; field?: string } {
  if (!payload || typeof payload !== "object") return {};
  const { code, params, field } = payload as { code?: unknown; params?: unknown; field?: unknown };
  if (typeof code !== "string") return {};
  return {
    code,
    params: params && typeof params === "object" && !Array.isArray(params) ? params as Record<string, string | number> : undefined,
    field: typeof field === "string" && field ? field : undefined
  };
}

async function ensureCsrf(signal: AbortSignal): Promise<void> {
  if (getCookie("csrftoken")) return;
  const response = await fetch("/api/auth/csrf", { credentials: "include", signal });
  if (!response.ok || !getCookie("csrftoken")) {
    throw new ApiError(t("common.client.csrfFailed"), response.status);
  }
}

async function responseText(response: Response) {
  try {
    return await response.text();
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError(t("common.client.responseReadFailed"), response.status);
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}, timeoutMs = requestTimeoutMs): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  headers.set("X-Plot-Catalog-Contract", CATALOG_CONTRACT);
  const requestController = new AbortController();
  let timedOut = false;
  // Keep caller cancellation recognizable even when its reason is not an AbortError.
  const abortFromCaller = () => requestController.abort();
  if (options.signal?.aborted) abortFromCaller();
  else options.signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = window.setTimeout(() => {
    timedOut = true;
    requestController.abort();
  }, timeoutMs);

  try {
    if (unsafeMethods.has(method)) {
      await ensureCsrf(requestController.signal);
      headers.set("X-CSRFToken", getCookie("csrftoken"));
    }
    if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const response = await fetch(path, {
      ...options, method, headers, signal: requestController.signal, credentials: "include"
    });
    const text = response.status === 204 ? "" : await responseText(response);

    if (!response.ok) {
      const looksLikeHtml = /<(?:!doctype|html|head|body)\b/i.test(text);
      let parsed: unknown;
      if (text && !looksLikeHtml) {
        try { parsed = JSON.parse(text); } catch { /* Plain-text errors are handled below. */ }
      }
      const { code, params, field } = errorCode(parsed);
      // A coded body is not field messages, even though its keys look like them.
      const parsedError = code ? {} : errorPayload(parsed);
      const isHostRejection = response.status === 400 && looksLikeHtml && /disallowedhost|invalid http_host/i.test(text);
      const fallback = response.status >= 500
        ? t("common.client.serverFailed")
        : isHostRejection
          ? t("common.client.hostRejected")
          : response.status === 400 ? t("common.client.invalidRequest") : `${response.status} ${response.statusText}`;
      // A code is worded here. The tests keep a release's codes and dictionary the same, so a code this page
      // does not know comes from a newer server, and loading the new page is the answer.
      const known = code ? apiErrorMessage(code, params) : undefined;
      const outdated = code === "contract_mismatch" || Boolean(code) && known === undefined;
      const message = code
        ? known ?? t("apiErrors.contract_mismatch")
        : parsedError.message ?? (text && !looksLikeHtml && text.length <= 500 ? text : fallback);
      const error = new ApiError(message, response.status, field ? { [field]: [message] } : parsedError.fields);
      error.code = code;
      error.outdated = outdated;
      // Sign-in's own refusals have codes of their own, so this is only a session that ended while in use.
      if (code === "authentication_required") endSession();
      throw error;
    }

    if (!text.trim()) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(t("common.client.invalidResponse"), response.status);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isAbortError(error)) {
      if (options.signal?.aborted && !timedOut) throw error;
      throw new ApiError(t("common.client.timeout"), 408);
    }
    throw new ApiError(t("common.client.connectionFailed"), 0);
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }
}
