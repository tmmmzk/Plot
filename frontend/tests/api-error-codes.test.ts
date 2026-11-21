import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { en } from "../src/i18n/en";
import { ko } from "../src/i18n/ko";

describe("서버 오류 코드와 일치", () => {
  // Written by the backend and kept current by its tests. Read when the test runs, since the frontend image
  // is built from this folder alone.
  const serverCodes: Record<string, string[]> = JSON.parse(readFileSync(join(import.meta.dirname, "../../backend/apps/core/api_error_codes.json"), "utf8"));
  const places = (text: string) => [...new Set([...text.matchAll(/\{(\w+)(?::[^}]*)?\}/g)].map((match) => match[1]))].sort();

  test("코드 목록 → 서버와 같음", () => {
    expect(Object.keys(ko.apiErrors).sort()).toEqual(Object.keys(serverCodes).sort());
  });

  test.each(Object.entries(serverCodes))("%s → 언어마다 문구의 자리가 서버 params와 같음", (code, params) => {
    for (const messages of [ko.apiErrors, en.apiErrors]) {
      expect(places((messages as Record<string, string>)[code])).toEqual([...params].sort());
    }
  });
});
