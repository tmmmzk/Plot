const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const formatting = loadSource('src/lib/format.ts');
const { mergeProviderRaw, mergeMediaMetadata, getDetailRows } = loadSource('src/features/detail/detailMetadata.ts', {}, {
  '../../lib/format': formatting,
  '../../lib/mediaDefinitions': definitions,
});
const { getSearchResultSummary } = loadSource('src/features/library/searchResultSummary.ts', {}, {
  '../../lib/mediaDefinitions': definitions,
});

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
  const catalog = (publication) => ({ ...definitions.emptyMediaMetadata.catalog, publication });
  const merged = mergeMediaMetadata(
    { catalog: catalog({ edition: { format: '종이책', statement: '개정판' } }) },
    { catalog: catalog({ edition: { pages: { value: 300, unit: 'page', basis: 'reported' } } }) }
  );
  assert.equal(merged.catalog.publication.edition.format, '종이책');
  assert.equal(merged.catalog.publication.edition.statement, '개정판');
  assert.equal(merged.catalog.publication.edition.pages.value, 300);
});

test('native manga novels use publication labels without changing identity', () => {
  const item = { ...mergeMediaMetadata(), media_type: 'manga', library_category: 'book',
    provider: 'anilist', media_format: 'NOVEL', media_status: 'RELEASING',
    catalog: { ...definitions.emptyMediaMetadata.catalog, publication: { first_published_at: { value: '2026-01-01', precision: 'day', basis: 'reported' } } } };
  const rows = getDetailRows(item);
  assert.ok(rows.some(([label, value]) => label === '연재 상태' && value === '연재 중'));
  assert.ok(rows.some(([label]) => label === '출간 시작'));
  assert.ok(!rows.some(([label]) => label.includes('방영')));
  assert.equal(item.media_type, 'manga');
});

test('book details distinguish sales, binding and edition facts from the work classification', () => {
  const item = { ...mergeMediaMetadata(), media_type: 'book', library_category: 'manga', provider: 'yes24',
    total: 999, catalog: { ...definitions.emptyMediaMetadata.catalog, publication: { edition: {
      format: '종이책', binding: '양장본', statement: '개정판', availability: '품절',
      pages: { value: 207, unit: 'page', basis: 'reported' }
    } } } };
  const rows = getDetailRows(item);
  assert.ok(rows.some(([label, value]) => label === '카테고리' && value === '만화'));
  assert.ok(rows.some(([label, value]) => label === '페이지' && value === '207쪽'));
  assert.ok(rows.some(([label, value]) => label === '판사항' && value === '개정판'));
  assert.ok(rows.some(([label, value]) => label === '제본' && value === '양장본'));
  assert.ok(rows.some(([label, value]) => label === '판매 상태' && value === '품절'));
  assert.ok(!rows.some(([label]) => ['형식', '보관 분류'].includes(label)));
});

test('unknown numeric facts are not displayed as invented totals', () => {
  for (const media_type of ['book', 'manga', 'game', 'movie', 'tv']) {
    const rows = getDetailRows({ ...mergeMediaMetadata(), media_type, provider: '', total: null });
    assert.ok(!rows.some(([, value]) => ['null', 'undefined', 'NaN', '0'].includes(value)));
  }
});

const searchResult = (overrides = {}) => ({
  provider_key: 'national-library-korea', provider_name: '국립중앙도서관', media_type: 'book',
  library_category: 'manga', title: '체인소 맨 15', subtitle: 'Tatsuki Fujimoto', year: 2026,
  metadata: {}, ...overrides,
});

test('search summaries hide the selected category, provider and routine publication data', () => {
  for (const edition_statement of ['기타', '무선제본', '양장본', '양장', 'PDF', 'EPUB', 'Paperback', 'Hardcover', '일반판']) {
    const item = searchResult({ metadata: { catalog: { publication: { edition: { format: '종이책', statement: edition_statement } } } } });
    assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
  }
});

test('mixed search and differing categories retain the category distinction', () => {
  assert.equal(getSearchResultSummary(searchResult(), ''), '만화 · Tatsuki Fujimoto · 2026');
  assert.equal(getSearchResultSummary(searchResult({ library_category: 'book' }), 'manga'), '도서 · Tatsuki Fujimoto · 2026');
});

test('search summaries keep meaningful edition differences without a separate row', () => {
  for (const edition_statement of ['개정판', '증보판', '큰글자도서', '큰 글씨 책', '합본', '축약판', 'Large Print', 'Revised Edition']) {
    const item = searchResult({ metadata: { catalog: { publication: { edition: { format: '전자책', statement: edition_statement } } } } });
    assert.equal(getSearchResultSummary(item, 'manga'), `${edition_statement} · Tatsuki Fujimoto · 2026`);
  }
});

test('search summaries show the provider when results mix providers', () => {
  const item = searchResult();
  assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
  assert.equal(getSearchResultSummary(item, 'manga', true), 'Tatsuki Fujimoto · 2026 · 국립중앙도서관');
});

test('title, edition and subtitle repetitions are removed ignoring spacing and case', () => {
  const item = searchResult({ title: 'THE HOBBIT (Revised Edition)', subtitle: 'The Hobbit',
    metadata: { catalog: { publication: { edition: { statement: 'Revised  Edition' } } } } });
  assert.equal(getSearchResultSummary(item, 'manga'), '2026');
  assert.equal(getSearchResultSummary(searchResult({ subtitle: '합본', metadata: { catalog: { publication: { edition: { statement: '합본' } } } } }), 'manga'), '합본 · 2026');
});

test('volume numbers remain meaningful without duplicating title numbers or matching partial digits', () => {
  const item = searchResult({ title: '체인소 맨', metadata: { catalog: { publication: { edition: { volume_label: '15' } } } } });
  assert.equal(getSearchResultSummary(item, 'manga'), '15권 · Tatsuki Fujimoto · 2026');
  item.title = '체인소 맨 15';
  assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
  item.metadata.catalog.publication.edition.volume_label = '1';
  assert.equal(getSearchResultSummary(item, 'manga'), '1권 · Tatsuki Fujimoto · 2026');
  item.title = '체인소 맨 08';
  item.metadata.catalog.publication.edition.volume_label = '8권';
  assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
});

test('game expansions keep type and platforms but not a repeated edition title or raw type code', () => {
  const item = searchResult({ provider_key: 'igdb', library_category: 'game', media_type: 'game',
    title: 'Cyberpunk 2077: Ultimate Edition', subtitle: 'PC (Microsoft Windows), PlayStation 5',
    metadata: { media_format: 'Bundle', edition_title: 'Ultimate Edition' } });
  assert.equal(getSearchResultSummary(item, 'game'), '번들 · PC (Microsoft Windows), PlayStation 5 · 2026');
  for (const media_format of ['Main Game', '3', '']) {
    item.metadata.media_format = media_format;
    assert.equal(getSearchResultSummary(item, 'game'), 'PC (Microsoft Windows), PlayStation 5 · 2026');
  }
  item.metadata.media_format = 'Expansion';
  assert.match(getSearchResultSummary(item, 'game'), /^확장팩 ·/);
});

test('video results hide a repeated original title but retain a different native title', () => {
  const item = searchResult({ provider_key: 'tmdb', media_type: 'movie', library_category: 'movie',
    title: '기생충', subtitle: '기생충', year: 2019 });
  assert.equal(getSearchResultSummary(item, 'movie'), '2019');
  item.subtitle = 'Parasite';
  assert.equal(getSearchResultSummary(item, 'movie'), 'Parasite · 2019');
});

test('empty metadata never adds placeholders and long text remains available to the tooltip', () => {
  const item = searchResult({ subtitle: '', year: null });
  assert.equal(getSearchResultSummary(item, 'manga'), '');
  item.subtitle = 'A long author name '.repeat(15).trim();
  assert.equal(getSearchResultSummary(item, 'manga'), item.subtitle);
});
