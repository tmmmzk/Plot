import { ko } from "../src/i18n/ko";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiError, apiFetch, isFieldError } from "../src/api/client";
import { setSignedIn } from "../src/lib/authSession";

// The server's contract snapshot; the client's marker is generated from it.
const snapshot: { info: { version: string } } = JSON.parse(readFileSync(join(import.meta.dirname, "../../backend/apps/media/catalog_contract.openapi.json"), "utf8"));

function server(answer: (path: string, init: RequestInit) => Promise<Response> | Response) {
  const fetch = vi.fn(async (path: string, init: RequestInit = {}) => answer(path, init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
// A fetch that only ends when its request is aborted, as a slow server's would.
const untilAborted = (signal?: AbortSignal | null) => new Promise<never>((_, reject) => {
  if (signal?.aborted) reject(signal.reason);
  else signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
});
const rejection = (pending: Promise<unknown>) => pending.then(() => { throw new Error("거절되지 않음"); }, (error: unknown) => error);

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("API 오류", () => {
  test("코드 오류 → 옛 페이지용 detail 대신 사전 문구", async () => {
    server(() => json({ code: "unknown_passkey", params: {}, detail: "새로고침해 주세요" }, 401));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ status: 401, code: "unknown_passkey", message: ko.apiErrors.unknown_passkey, outdated: false });
  });

  test("이 페이지가 모르는 코드 → 더 새 서버이므로 새로고침 안내", async () => {
    server(() => json({ code: "from_a_newer_server", params: { name: "x" }, detail: "새로고침해 주세요" }, 400));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ status: 400, code: "from_a_newer_server", message: ko.apiErrors.contract_mismatch, fields: undefined, outdated: true });
  });

  test("필드를 가리키는 코드 오류 → 그 입력칸만 사전 문구로 표시", async () => {
    server(() => json({ code: "username_taken", params: {}, field: "username" }, 409));
    const error = await rejection(apiFetch("/api/test"));
    expect(error).toMatchObject({ code: "username_taken", fields: { username: [ko.apiErrors.username_taken] } });
    expect(isFieldError(error, "username")).toBe(true);
    expect(isFieldError(error, "email")).toBe(false);
  });

  test("params가 있는 코드 오류 → 문구에 값을 채움", async () => {
    server(() => json({ code: "password_too_short", params: { min_length: 10 }, field: "new_password" }, 400));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ message: ko.apiErrors.password_too_short.replace("{min_length}", "10") });
  });

  test("로그인한 화면에서 세션이 끝남 → 로그인 화면으로 새로고침, 로그인 거절 401 → 그대로", async () => {
    const location = { reload: vi.fn() };
    vi.stubGlobal("location", location);
    setSignedIn(true);
    try {
      server(() => json({ code: "login_failed", params: {} }, 401));
      await expect(apiFetch("/api/test")).rejects.toMatchObject({ code: "login_failed" });
      expect(location.reload).not.toHaveBeenCalled();
      server(() => json({ code: "authentication_required", params: {} }, 401));
      await expect(apiFetch("/api/test")).rejects.toMatchObject({ status: 401, code: "authentication_required", message: ko.apiErrors.authentication_required });
      expect(location.reload).toHaveBeenCalledOnce();
    } finally {
      setSignedIn(false);
      sessionStorage.clear();
    }
  });

  test("코드 오류 → 2단계 인증 code 칸을 잘못된 입력으로 표시하지 않음", async () => {
    server(() => json({ code: "unknown_passkey", params: {} }, 401));
    expect(isFieldError(await rejection(apiFetch("/api/test")), "code")).toBe(false);
  });

  test("객체에 원래 있는 이름의 코드 → 사전 문구로 보지 않음", async () => {
    server(() => json({ code: "toString", params: {} }, 400));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ code: "toString", message: ko.apiErrors.contract_mismatch, outdated: true });
  });

  test("코드 없는 detail → 서버 문구 그대로", async () => {
    server(() => json({ detail: "작품을 찾을 수 없습니다" }, 404));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ status: 404, code: undefined, message: "작품을 찾을 수 없습니다" });
  });

  test("필드 검증 오류 → 메시지와 필드별 메시지", async () => {
    server(() => json({ detail: [{ loc: ["body", "email"], msg: "올바른 이메일을 입력해 주세요" }] }, 422));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ message: "올바른 이메일을 입력해 주세요", fields: { email: ["올바른 이메일을 입력해 주세요"] } });
  });

  test("칸 하나에 대한 오류 → 그 칸만 표시", async () => {
    server(() => json({ detail: [{ loc: ["body", "current_password"], msg: "현재 비밀번호가 올바르지 않습니다" }] }, 400));
    const error = await rejection(apiFetch("/api/test"));
    expect(error).toMatchObject({ message: "현재 비밀번호가 올바르지 않습니다" });
    expect([isFieldError(error, "current_password"), isFieldError(error, "new_password")]).toEqual([true, false]);
  });

  test.each([
    ["빈 400", new Response("", { status: 400 }), ko.common.client.invalidRequest],
    ["호스트 거부", new Response("<html>DisallowedHost: Invalid HTTP_HOST header</html>", { status: 400 }), ko.common.client.hostRejected]
  ])("%s → 그에 맞는 안내", async (_, response, message) => {
    server(() => response);
    await expect(apiFetch("/api/test")).rejects.toThrow(message);
  });

  test("빈 성공 응답 → undefined", async () => {
    server(() => new Response("", { status: 200 }));
    await expect(apiFetch("/api/test")).resolves.toBeUndefined();
  });

  test("JSON이 아닌 성공 응답 → 응답 형식 오류", async () => {
    server(() => new Response("not-json", { status: 200 }));
    await expect(apiFetch("/api/test")).rejects.toThrow(ko.common.client.invalidResponse);
  });
});

describe("계약 표식", () => {
  const message = "새 버전이 배포되었습니다. 페이지를 새로고침해 주세요.";

  test.each(["GET", "PATCH"])("%s → 서버 스냅숏의 계약 버전을 보냄", async (method) => {
    document.cookie = "csrftoken=test-csrf";
    const fetch = server(() => json({ detail: message, code: "contract_mismatch" }, 409));
    await rejection(apiFetch("/api/media/library/1", { method }));
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get("X-Plot-Catalog-Contract")).toBe(snapshot.info.version);
  });

  test("계약 불일치 409 → 계약 오류, 문구는 서버 detail 대신 사전", async () => {
    server(() => json({ code: "contract_mismatch", params: {}, detail: message }, 409));
    await expect(apiFetch("/api/media/library/1")).rejects.toMatchObject({ status: 409, code: "contract_mismatch", message: ko.apiErrors.contract_mismatch, outdated: true });
  });

  test("다른 409 → 계약 오류 아님", async () => {
    server(() => json({ detail: "작품이 변경되었습니다" }, 409));
    await expect(apiFetch("/api/test")).rejects.toMatchObject({ status: 409, code: undefined });
  });
});

describe("취소와 시간 제한", () => {
  test("호출자 취소 → AbortError 그대로", async () => {
    server((_, init) => untilAborted(init.signal));
    const controller = new AbortController();
    const cancelled = apiFetch("/api/test", { signal: controller.signal }, 100);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  });

  test("시간 제한 → 408 API 오류", async () => {
    server((_, init) => untilAborted(init.signal));
    await expect(apiFetch("/api/test", {}, 1)).rejects.toMatchObject({ status: 408 });
  });

  test("CSRF 준비 중 시간 제한 → 408 API 오류", async () => {
    server((_, init) => untilAborted(init.signal));
    await expect(apiFetch("/api/test", { method: "POST" }, 1)).rejects.toMatchObject({ status: 408 });
  });

  const phases = ["보내기 전", "CSRF 준비", "응답 대기", "본문 읽기"] as const;
  test.each(phases.flatMap((phase) => [[phase, "Error"], [phase, "문자열"]] as const))("%s 중 사용자 사유(%s)로 취소 → AbortError", async (phase, reasonKind) => {
    const reason = reasonKind === "Error" ? new Error("화면 이동") : "화면 이동";
    const controller = new AbortController();
    let reached!: () => void;
    const started = new Promise<void>((resolve) => { reached = resolve; });
    const fetch = server((_, init) => {
      reached();
      if (phase === "본문 읽기") return { ok: true, status: 200, text: () => untilAborted(init.signal) } as unknown as Response;
      return untilAborted(init.signal);
    });
    if (phase === "보내기 전") controller.abort(reason);
    const pending = rejection(apiFetch("/api/test", { method: phase === "CSRF 준비" ? "POST" : "GET", signal: controller.signal }));
    if (phase !== "보내기 전") {
      await started;
      controller.abort(reason);
    }
    const error = await pending;
    expect(error).toMatchObject({ name: "AbortError" });
    expect(error).not.toBeInstanceOf(ApiError);
    // An already aborted request still reaches fetch, which rejects at once.
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([phase === "CSRF 준비" ? "/api/auth/csrf" : "/api/test"]);
  });
});
