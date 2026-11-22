import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { completeAuthTransition, installAuthSessionSync } from "../src/lib/authSession";

// jsdom cannot change documents, so the test keeps the calls instead.
const location = { replace: vi.fn(), reload: vi.fn() };
beforeEach(() => {
  location.replace.mockReset();
  location.reload.mockReset();
  vi.stubGlobal("location", location);
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("로그인/로그아웃 뒤", () => {
  test("다른 탭에 알릴 표식 저장 → 새 문서로 이동", () => {
    completeAuthTransition("/login");
    expect(localStorage.getItem("plot-auth-session")).toBeTruthy();
    expect(location.replace).toHaveBeenCalledExactlyOnceWith("/login");
  });

  test("탭에 남긴 작업 → 다음 계정에 남기지 않음", () => {
    sessionStorage.setItem("plot-collage-draft", "{}");
    completeAuthTransition("/");
    expect(sessionStorage.length).toBe(0);
  });

  test("저장소가 막힘 → 그래도 새 문서로 이동", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("저장소 막힘"); });
    completeAuthTransition("/");
    expect(location.replace).toHaveBeenCalledExactlyOnceWith("/");
  });
});

describe("쓰는 도중 끝난 세션", () => {
  // Each test starts from a newly loaded page, as the reload it asks for would give.
  const freshModule = async () => {
    vi.resetModules();
    return import("../src/lib/authSession");
  };

  test("로그인한 화면 → 탭에 남긴 작업을 지우고 이유를 남겨 새로고침, 여러 번 와도 한 번", async () => {
    const session = await freshModule();
    sessionStorage.setItem("plot-collage-draft", "{}");
    session.setSignedIn(true);
    session.endSession();
    session.endSession();
    expect(location.reload).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem("plot-collage-draft")).toBeNull();
    expect(session.sessionEnded()).toBe(true);
    session.forgetSessionEnded();
    expect(session.sessionEnded()).toBe(false);
  });

  test("로그인 화면이나 처음 불러오는 중 → 그대로", async () => {
    const session = await freshModule();
    session.endSession();
    session.setSignedIn(true);
    session.setSignedIn(false);
    session.endSession();
    expect(location.reload).not.toHaveBeenCalled();
    expect(session.sessionEnded()).toBe(false);
  });
});

describe("다른 탭과 되살린 문서", () => {
  // Listeners stay on the shared window for the file, so each test installs them once at most.
  installAuthSessionSync();
  const storage = (key: string) => window.dispatchEvent(new StorageEvent("storage", { key }));
  const pageshow = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));

  test("다른 탭의 로그인 표식 → 탭에 남긴 작업을 지우고 새로고침, 다시 알리지 않음", () => {
    sessionStorage.setItem("plot-collage-draft", "{}");
    storage("plot-auth-session");
    expect(sessionStorage.length).toBe(0);
    expect(location.reload).toHaveBeenCalledOnce();
    expect(localStorage.getItem("plot-auth-session")).toBeNull();
  });

  test("다른 설정 변경 → 그대로", () => {
    storage("unrelated-setting");
    expect(location.reload).not.toHaveBeenCalled();
  });

  test("뒤로/앞으로 되살린 문서 → 새로고침, 새로 연 문서 → 그대로", () => {
    pageshow(false);
    expect(location.reload).not.toHaveBeenCalled();
    pageshow(true);
    expect(location.reload).toHaveBeenCalledOnce();
  });
});
