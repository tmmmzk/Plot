import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, test } from "vitest";

const sourceRoot = join(import.meta.dirname, "..", "src");
const compatibilityEntries = ["api/index.ts", "types.ts", "lib/media.ts"];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(target) : /\.(?:ts|tsx)$/.test(entry.name) ? [target] : [];
  });
}
const files = sourceFiles(sourceRoot);
const name = (filename: string) => relative(sourceRoot, filename);

function relativeDependencies(filename: string) {
  const source = readFileSync(filename, "utf8");
  const staticImport = /\b(?:import|export)\s+(?:type\s+)?(?:[^"'`;]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  const dynamicImport = /\bimport\(\s*["'](\.[^"']+)["']\s*\)/g;
  return [...source.matchAll(staticImport), ...source.matchAll(dynamicImport)].flatMap(([, specifier]) => {
    const base = resolve(dirname(filename), specifier);
    const resolved = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]
      .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
    return resolved ? [resolved] : [];
  });
}

// The first cycle found, as a chain of source paths, or null.
function firstCycle() {
  const graph = new Map(files.map((filename) => [filename, relativeDependencies(filename)]));
  const visited = new Set<string>();
  const stack: string[] = [];
  const visit = (filename: string): string[] | null => {
    const start = stack.indexOf(filename);
    if (start >= 0) return [...stack.slice(start), filename].map(name);
    if (visited.has(filename)) return null;
    visited.add(filename);
    stack.push(filename);
    for (const dependency of graph.get(filename) ?? []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    stack.pop();
    return null;
  };
  for (const filename of graph.keys()) {
    const cycle = visit(filename);
    if (cycle) return cycle.join(" -> ");
  }
  return null;
}

describe("모듈 경계", () => {
  test("기능 코드 → 호환용 API/타입/media 재수출을 거치지 않음", () => {
    const offenders = files
      .filter((filename) => !compatibilityEntries.some((entry) => filename.endsWith(entry)))
      .filter((filename) => /from\s+["'](?:\.\.\/)+(?:api|types|lib\/media)["']/.test(readFileSync(filename, "utf8")))
      .map(name);
    expect(offenders).toEqual([]);
  });

  test.each(compatibilityEntries)("호환 진입점 %s → 재수출만", (entry) => {
    const executable = readFileSync(join(sourceRoot, entry), "utf8").split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("//") && !line.startsWith("export * from "));
    expect(executable).toEqual([]);
  });

  test("순환 의존성 없음", () => {
    expect(firstCycle()).toBeNull();
  });

  test("React Query 키 → queryKeys에서만 만듦", () => {
    const inlineKey = /\bqueryKey\s*:\s*\[|\.(?:setQueryData|invalidateQueries|removeQueries|cancelQueries)\s*(?:<[^>]+>)?\s*\(\s*\[/;
    const offenders = files.filter((filename) => !filename.endsWith("lib/queryKeys.ts") && inlineKey.test(readFileSync(filename, "utf8"))).map(name);
    expect(offenders).toEqual([]);
  });
});
