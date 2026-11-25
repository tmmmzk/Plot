import { afterEach, expect, test } from "vitest";

import { setLanguage, t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { searchProblemsText } from "../src/lib/searchProblems";

afterEach(() => setLanguage("ko"));

test("Plot이 이름 붙인 문제 → 화면 언어 문구, 제공자 자체 오류 → 받은 문구 그대로", () => {
  const text = searchProblemsText(t, [
    { provider_key: "tmdb", provider_name: "TMDB", message: "server text", code: "late" },
    { provider_key: "anilist", provider_name: "AniList", message: "AniList 검색 실패", code: "" }
  ]);
  expect(text).toBe(`TMDB: ${ko.common.searchProblems.late} / AniList: AniList 검색 실패`);
});
