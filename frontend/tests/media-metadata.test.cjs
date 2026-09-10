const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { mergeProviderRaw, mergeMediaMetadata, getDetailRows } = loadSource('src/lib/media.ts');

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

test('edition metadata survives sparse detail responses', () => {
  const merged = mergeMediaMetadata({ publication_format: '종이책', edition_statement: '개정판' }, { edition_statement: '' });
  assert.equal(merged.publication_format, '종이책');
  assert.equal(merged.edition_statement, '개정판');
});

test('native manga novels use publication labels without changing identity', () => {
  const item = { ...mergeMediaMetadata(), media_type: 'manga', library_category: 'book',
    provider: 'anilist', media_format: 'NOVEL', media_status: 'RELEASING', release_date: '2026-01-01' };
  const rows = getDetailRows(item);
  assert.ok(rows.some(([label, value]) => label === '연재 상태' && value === '연재 중'));
  assert.ok(rows.some(([label]) => label === '출간 시작'));
  assert.ok(!rows.some(([label]) => label.includes('방영')));
  assert.equal(item.media_type, 'manga');
});
