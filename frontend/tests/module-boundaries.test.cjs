const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sourceRoot = path.join(__dirname, '..', 'src');

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(target) : /\.(?:ts|tsx)$/.test(entry.name) ? [target] : [];
  });
}

function relativeDependencies(filename) {
  const source = fs.readFileSync(filename, 'utf8');
  const specifiers = [];
  const staticImport = /\b(?:import|export)\s+(?:type\s+)?(?:[^"'`;]*?\s+from\s+)?["'](\.[^"']+)["']/g;
  const dynamicImport = /\bimport\(\s*["'](\.[^"']+)["']\s*\)/g;
  for (const pattern of [staticImport, dynamicImport]) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1]);
  }
  return specifiers.flatMap(specifier => {
    const base = path.resolve(path.dirname(filename), specifier);
    const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')];
    const resolved = candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    return resolved ? [resolved] : [];
  });
}

test('기능 코드는 호환용 API·타입·media 재수출 경로에 의존하지 않는다', () => {
  for (const filename of sourceFiles(sourceRoot)) {
    if (['api/index.ts', 'types.ts', 'lib/media.ts'].some(suffix => filename.endsWith(suffix))) continue;
    const source = fs.readFileSync(filename, 'utf8');
    assert.doesNotMatch(source, /from\s+["'](?:\.\.\/)+api["']/, filename);
    assert.doesNotMatch(source, /from\s+["'](?:\.\.\/)+types["']/, filename);
    assert.doesNotMatch(source, /from\s+["'](?:\.\.\/)+lib\/media["']/, filename);
  }
});

test('호환 진입점은 구현 없이 명시적인 재수출만 제공한다', () => {
  for (const relative of ['api/index.ts', 'types.ts', 'lib/media.ts']) {
    const source = fs.readFileSync(path.join(sourceRoot, relative), 'utf8');
    const executableLines = source.split('\n').filter(line => {
      const trimmed = line.trim();
      return trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('export * from ');
    });
    assert.deepEqual(executableLines, [], relative);
  }
});

test('소스 모듈 사이에 순환 의존성이 없다', () => {
  const graph = new Map(sourceFiles(sourceRoot).map(filename => [filename, relativeDependencies(filename)]));
  const visited = new Set();
  const active = new Set();
  const stack = [];

  const visit = (filename) => {
    if (active.has(filename)) {
      const cycleStart = stack.indexOf(filename);
      const cycle = [...stack.slice(cycleStart), filename]
        .map(item => path.relative(sourceRoot, item))
        .join(' -> ');
      assert.fail(`순환 의존성: ${cycle}`);
    }
    if (visited.has(filename)) return;
    visited.add(filename);
    active.add(filename);
    stack.push(filename);
    for (const dependency of graph.get(filename) ?? []) visit(dependency);
    stack.pop();
    active.delete(filename);
  };

  for (const filename of graph.keys()) visit(filename);
});

test('React Query 키는 queryKeys에서 가져온다', () => {
  for (const filename of sourceFiles(sourceRoot)) {
    if (filename.endsWith('lib/queryKeys.ts')) continue;
    const source = fs.readFileSync(filename, 'utf8');
    assert.doesNotMatch(source, /\bqueryKey\s*:\s*\[/, filename);
    assert.doesNotMatch(
      source,
      /\.(?:setQueryData|invalidateQueries|removeQueries|cancelQueries)\s*(?:<[^>]+>)?\s*\(\s*\[/,
      filename
    );
  }
});
