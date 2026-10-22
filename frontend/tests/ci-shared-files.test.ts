import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

test("프론트 테스트가 읽는 백엔드 파일 → 바뀌면 CI가 프론트 검사도 실행", () => {
  const testsDir = import.meta.dirname;
  const readByTests = new Set<string>();
  for (const file of readdirSync(testsDir).filter((entry) => /\.(?:cjs|ts|tsx)$/.test(entry))) {
    for (const match of readFileSync(join(testsDir, file), "utf8").matchAll(/['"]\.\.\/\.\.\/(backend\/[^'"]+)['"]/g)) readByTests.add(match[1]);
  }
  const workflow = readFileSync(join(testsDir, "../../.github/workflows/container-images.yml"), "utf8");
  // The PR change detection lists these paths in a case pattern whose branch turns on both checks.
  const shared = workflow.match(/^\s*((?:backend\/[^\s|)]+\|?)+)\)\s*\n([\s\S]*?);;/m);
  expect(shared).not.toBeNull();
  expect([...readByTests].sort()).toEqual(shared![1].split("|").sort());
  expect(shared![2]).toMatch(/^\s*backend=true\s*$/m);
  expect(shared![2]).toMatch(/^\s*frontend=true\s*$/m);
  // Bash stops at the first matching arm, so the catch-all must come after the shared paths.
  expect(workflow.search(/^\s*backend\/\*\)/m)).toBeGreaterThan(shared!.index!);
});
