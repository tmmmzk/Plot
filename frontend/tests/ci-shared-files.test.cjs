const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('프론트엔드 테스트가 읽는 백엔드 파일이 바뀌면 CI가 프론트엔드 검사도 실행한다', () => {
  const testsDir = __dirname;
  const readByTests = new Set();
  for (const name of fs.readdirSync(testsDir).filter((file) => /\.(cjs|ts|tsx)$/.test(file))) {
    const source = fs.readFileSync(path.join(testsDir, name), 'utf8');
    for (const match of source.matchAll(/['"]\.\.\/\.\.\/(backend\/[^'"]+)['"]/g)) readByTests.add(match[1]);
  }
  const workflow = fs.readFileSync(path.join(testsDir, '../../.github/workflows/container-images.yml'), 'utf8');
  // The PR change detection lists these paths in a case pattern whose branch turns on both checks.
  const shared = workflow.match(/^\s*((?:backend\/[^\s|)]+\|?)+)\)\s*\n([\s\S]*?);;/m);
  assert.ok(shared, 'shared backend paths are listed in the change detection');
  assert.ok(readByTests.size > 0);
  assert.deepEqual([...readByTests].sort(), shared[1].split('|').sort());
  assert.match(shared[2], /^\s*backend=true\s*$/m);
  assert.match(shared[2], /^\s*frontend=true\s*$/m);
  // Bash stops at the first matching arm, so the catch-all must come after the shared paths.
  assert.ok(workflow.search(/^\s*backend\/\*\)/m) > shared.index, 'shared paths come before backend/*)');
});
