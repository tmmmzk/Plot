import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, test } from "vitest";

const sourceRoot = join(import.meta.dirname, "..", "src");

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
  test("순환 의존성 없음", () => {
    expect(firstCycle()).toBeNull();
  });

  test("React Query 키 → queryKeys에서만 만듦", () => {
    const inlineKey = /\bqueryKey\s*:\s*\[|\.(?:setQueryData|invalidateQueries|removeQueries|cancelQueries)\s*(?:<[^>]+>)?\s*\(\s*\[/;
    const offenders = files.filter((filename) => !filename.endsWith("lib/queryKeys.ts") && inlineKey.test(readFileSync(filename, "utf8"))).map(name);
    expect(offenders).toEqual([]);
  });
});
