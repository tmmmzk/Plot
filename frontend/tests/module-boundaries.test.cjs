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
