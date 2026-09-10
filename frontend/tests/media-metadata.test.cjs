const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { mergeProviderRaw } = loadSource('src/lib/media.ts');

test('empty provider detail keeps synopsis and other search metadata', () => {
  const searchRaw = { contents: '검색에서 받은 시놉시스', isbn: '9788996991342' };
  const merged = mergeProviderRaw(searchRaw, {});

  assert.equal(merged.contents, searchRaw.contents);
  assert.equal(merged.isbn, searchRaw.isbn);
});

test('provider detail enriches search metadata without dropping existing fields', () => {
  const merged = mergeProviderRaw(
    { contents: '검색 시놉시스', isbn: '9788996991342' },
    { contents: '상세 시놉시스', publisher: '출판사' }
  );

  assert.equal(merged.contents, '상세 시놉시스');
  assert.equal(merged.isbn, '9788996991342');
  assert.equal(merged.publisher, '출판사');
});
