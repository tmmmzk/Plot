import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { t } from "../src/i18n";
import { discoverSectionTitles } from "../src/features/discover/DiscoverScreen";

describe("서버 둘러보기 섹션과 일치", () => {
  // Read from the backend source when the test runs; the frontend image is built without it.
  // Whole paths, so the CI check that lists the backend files frontend tests read can find them.
  const source = readFileSync(join(import.meta.dirname, "../../backend/apps/providers/discover.py"), "utf8");
  const table = source.slice(source.indexOf("DISCOVER_SECTIONS"), source.indexOf("\n}\n", source.indexOf("DISCOVER_SECTIONS")));
  const serverSections = Object.fromEntries([...table.matchAll(/^\s{4}"([a-z]+)": \("[^"]+", \(([^)]*)\)\),$/gm)]
    .map((match) => [match[1], [...match[2].matchAll(/"([^"]+)"/g)].map((key) => key[1])]));
  const titles = discoverSectionTitles(t);

  test("분류 목록 → 서버와 같음", () => {
    expect(Object.keys(serverSections).sort()).toEqual(Object.keys(titles).sort());
  });

  test.each(Object.keys(titles))("%s 섹션 → 서버 키마다 제목 하나", (category) => {
    expect(Object.keys(titles[category as keyof typeof titles]).sort()).toEqual([...serverSections[category]].sort());
  });
});
