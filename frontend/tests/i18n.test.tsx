import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { countWord, setLanguage, t, useT } from "../src/i18n";
import { en } from "../src/i18n/en";
import { ko } from "../src/i18n/ko";

function leaves(messages: object, prefix = ""): Array<[string, string]> {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === "string" ? [[`${prefix}${key}`, value] as [string, string]] : leaves(value as object, `${prefix}${key}.`));
}
// A language may count repeats where Korean counts playthroughs: playthroughArgs passes both.
const places = (text: string) => [...text.matchAll(/\{(\w+)(?::[^}]*)?\}/g)].map((match) => match[1] === "repeat" ? "playthrough" : match[1]).sort();

describe("사전", () => {
  test("영어는 한국어와 같은 키를 모두 채움", () => {
    expect(leaves(en).map(([key]) => key)).toEqual(leaves(ko).map(([key]) => key));
    expect(leaves(en).filter(([, text]) => !text.trim())).toEqual([]);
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

  test("{이름:을} 자리는 값 끝소리에 맞는 조사를 붙임", async () => {
    vi.resetModules();
    vi.doMock("../src/i18n/ko", async (original) => {
      const actual = await original<typeof import("../src/i18n/ko")>();
      return { ...actual, ko: { ...actual.ko, app: { ...actual.ko.app, nav: { ...actual.ko.app.nav, home: "{title:을} 지웠습니다" } } } };
    });
    try {
      const i18n = await import("../src/i18n");
      i18n.setLanguage("ko");
      const remove = (title: string) => (i18n.t as (key: string, params: Record<string, string>) => string)("app.nav.home", { title });
      expect([remove("기생충"), remove("파묘"), remove("Her")]).toEqual(["기생충을 지웠습니다", "파묘를 지웠습니다", "Her을 지웠습니다"]);
    } finally {
      vi.doUnmock("../src/i18n/ko");
      vi.resetModules();
    }
  });

  test("{수:낱말/낱말들} 자리는 수와 그 수가 받는 형태의 낱말", () => {
    try {
      setLanguage("en");
      expect([1, 2, 0, "1,234"].map((count) => t("timeline.monthSummary.works", { count }))).toEqual(["1 title", "2 titles", "0 titles", "1,234 titles"]);
      expect(["1.0", "1"].map((age) => t("stats.eras.averageAge", { age }))).toEqual(["Watched titles released 1.0 years ago on average", "Watched titles released 1 year ago on average"]);
      expect([1, 3, `1.${"0".repeat(150)}`].map((count) => countWord(en.stats.units.work, count))).toEqual([" title", " titles", " titles"]);
      setLanguage("ko");
      expect(t("timeline.monthSummary.works", { count: 1 })).toBe("작품 1개");
      expect(countWord(ko.stats.units.work, 3)).toBe("편");
    } finally {
      setLanguage("ko");
    }
  });

  test("재인증 안내는 무엇을 바꾸기 전인지를 받아 한 문장으로 이어짐", () => {
    try {
      setLanguage("en");
      expect(t("settings.securityReauth.credentials", { before: t("settings.account.beforeEmailChange") }))
        .toBe("Before changing your email, enter your current password.");
      setLanguage("ko");
      expect(t("settings.securityReauth.credentials", { before: t("settings.account.beforeEmailChange") }))
        .toBe("이메일을 변경하기 전에 현재 비밀번호를 입력해 주세요.");
    } finally {
      setLanguage("ko");
    }
  });

  test("언어를 바꾸면 useT를 쓰는 화면이 새 언어로 바뀜", () => {
    function Logout() {
      const translate = useT();
      return <button type="button">{translate("app.account.logout")}</button>;
    }
    render(<Logout />);
    expect(screen.getByRole("button").textContent).toBe(ko.app.account.logout);
    act(() => setLanguage("en"));
    expect(screen.getByRole("button").textContent).toBe(en.app.account.logout);
    expect(document.documentElement.lang).toBe("en");
  });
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
