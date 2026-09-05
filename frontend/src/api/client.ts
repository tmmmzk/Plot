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

let csrfRequest: Promise<void> | undefined;

async function ensureCsrf(): Promise<void> {
  if (getCookie("csrftoken")) return;
  if (!csrfRequest) {
    csrfRequest = (async () => {
      const response = await fetch("/api/auth/csrf", { credentials: "include" });
      if (!response.ok || !getCookie("csrftoken")) {
        throw new ApiError("보안 토큰을 준비하지 못했습니다", response.status);
      }
    })().finally(() => { csrfRequest = undefined; });
  }
  return csrfRequest;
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
