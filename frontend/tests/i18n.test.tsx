import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { setLanguage, t, useT } from "../src/i18n";
import { en } from "../src/i18n/en";
import { ko } from "../src/i18n/ko";

function leaves(messages: object, prefix = ""): Array<[string, string]> {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === "string" ? [[`${prefix}${key}`, value] as [string, string]] : leaves(value as object, `${prefix}${key}.`));
}
const places = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("사전", () => {
  test("영어 키는 모두 한국어에 있고 비어 있지 않음", () => {
    const korean = new Set(leaves(ko).map(([key]) => key));
    expect(leaves(en).filter(([key, text]) => !korean.has(key) || !text.trim())).toEqual([]);
  });

  test("영어 문구의 {이름} 자리는 한국어와 같음", () => {
    const korean = new Map(leaves(ko));
    const mismatched = leaves(en).filter(([key, text]) => places(text).join() !== places(korean.get(key)!).join());
    expect(mismatched).toEqual([]);
  });
});

describe("t", () => {
  test("{이름} 자리에 값을 넣음", () => {
    expect(t("app.titles.searchResults", { query: "기생충" })).toBe("기생충 검색 결과");
  });

  test("언어를 바꾸면 useT를 쓰는 화면이 새 언어로 바뀜", () => {
    function Logout() {
      const translate = useT();
      return <button type="button">{translate("app.account.logout")}</button>;
    }
    render(<Logout />);
    expect(screen.getByRole("button").textContent).toBe(ko.app.account.logout);
    act(() => setLanguage("en"));
    expect(screen.getByRole("button").textContent).toBe(en.app?.account?.logout ?? ko.app.account.logout);
    expect(document.documentElement.lang).toBe("en");
  });
});

test("번역하지 않은 키는 한국어로 표시", async () => {
  vi.resetModules();
  vi.doMock("../src/i18n/en", () => ({ en: {} }));
  try {
    const i18n = await import("../src/i18n");
    i18n.setLanguage("en");
    expect(i18n.t("app.account.menu", { username: "사용자" })).toBe("사용자 계정 메뉴");
  } finally {
    vi.doUnmock("../src/i18n/en");
    vi.resetModules();
  }
});

describe("처음 언어", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    localStorage.clear();
  });

  async function startingLanguage() {
    vi.resetModules();
    const { currentLanguage } = await import("../src/i18n");
    return currentLanguage();
  }

  test("저장된 언어가 없으면 브라우저 언어 중 지원하는 첫 언어", async () => {
    localStorage.clear();
    vi.stubGlobal("navigator", { ...navigator, languages: ["fr-FR", "en-GB", "ko-KR"] });
    expect(await startingLanguage()).toBe("en");
  });

  test("지원하는 브라우저 언어가 없으면 한국어", async () => {
    localStorage.clear();
    vi.stubGlobal("navigator", { ...navigator, languages: ["fr-FR"] });
    expect(await startingLanguage()).toBe("ko");
  });

  test("로그인했던 계정의 언어가 브라우저 언어보다 먼저", async () => {
    localStorage.setItem("plot-language", "ko");
    vi.stubGlobal("navigator", { ...navigator, languages: ["en-US"] });
    expect(await startingLanguage()).toBe("ko");
  });
});
