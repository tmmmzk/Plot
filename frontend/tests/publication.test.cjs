const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const preferences = definitions.defaultPreferences;
const formatting = loadSource('src/lib/format.ts');
const metadata = loadSource('src/features/detail/detailMetadata.ts', {}, {
  '../../lib/format': formatting, '../../lib/mediaDefinitions': definitions,
});
const models = loadSource('src/features/detail/detailModels.ts', {}, {
  '../../lib/mediaDefinitions': definitions,
  '../../lib/librarySelectors': loadSource('src/lib/librarySelectors.ts', {}, { './format': formatting, './mediaDefinitions': definitions }),
  './detailMetadata': metadata, './seasonOverview': loadSource('src/features/detail/seasonOverview.ts', {}, { '../../lib/mediaDefinitions': definitions }),
});
const fixture = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_publication.fixture.json'), 'utf8'));
const catalog = (publication) => ({ ...definitions.emptyCatalog, publication });
// A search result as the catalog screen gets it, and a provider's details for it.
const searchResult = ({ provider, id, ...fields }) => ({
  original_title: null, release_year: null, source: { provider, id, url: '' },
  images: { poster: { url: '' }, backdrop: { url: '' } }, progress_unit: 'page', ...fields,
});
const details = (fields) => ({ images: { backdrop: { url: '' }, point_color: '' }, ...fields });

test('제공처별 계약은 작품 날짜와 판본 날짜, 쪽수와 권차를 구분해 표시한다', () => {
  for (const example of fixture) {
    const item = { title: 'Title', provider: example.provider,
      media_type: example.media_type, release_year: null, total: 9999, catalog: catalog(example.expected) };
    const rows = Object.fromEntries(metadata.getDetailRows(item, preferences));
    const publication = example.expected;
    if (publication.first_published_at) assert.equal(rows[example.media_type === 'book' ? '최초 출간' : '출간 시작'], publication.first_published_at.value);
    if (publication.edition?.published_at) assert.equal(rows[example.provider === 'open-library' ? '판본 출간일' : '출간일'], publication.edition.published_at.value);
    if (publication.edition?.pages) assert.equal(rows['페이지'], `${publication.edition.pages.value}쪽`);
    if (publication.estimated_pages) assert.equal(rows['페이지'], '약 304쪽');
    if (publication.edition?.volume_label) {
      assert.equal(rows['권차'], '2');
      assert.equal(rows['권수'], undefined);
    }
    if (publication.edition?.physical_description) assert.equal(rows['물리 사양'], publication.edition.physical_description);
    if (publication.edition?.statement === null) assert.equal(rows['판사항'], undefined);
    if (publication.edition?.languages) assert.equal(rows['언어'], '영어, 프랑스어');
    if (publication.edition?.isbns) assert.equal(rows['ISBN'], publication.edition.isbns.join(', '));
  }
});

test('추정 페이지와 권수는 자동 기록 분량이 되지 않고 확정 쪽수와 챕터만 쓰인다', () => {
  for (const [type, publication, expected] of [
    ['book', fixture[1].expected, null], ['book', fixture[2].expected, 207],
    ['manga', fixture[5].expected, null],
    ['manga', { chapters: { value: 12, unit: 'chapter', basis: 'reported' }, volumes: { value: 7, unit: 'volume', basis: 'reported' } }, 12],
    ['book', { edition: { pages: { value: 0, unit: 'page', basis: 'reported' } } }, null],
  ]) {
    const result = searchResult({ provider: 'source', id: '1', title: 'Title', media_type: type, total: 9999, ...definitions.unloadedCatalogFacts(type) });
    const model = models.createCatalogDetailModel({ preferences, library: [], result, detail: details({ catalog: catalog(publication) }) });
    assert.equal(model.enrichedResult.total, expected);
    // Until the details come, the result's own total stands.
    assert.equal(models.createCatalogDetailModel({ preferences, library: [], result }).enrichedResult.total, 9999);
  }
  const rows = metadata.getDetailRows({ catalog: definitions.emptyCatalog, provider: '', media_type: 'book', total: 9999, release_year: null }, preferences);
  assert.ok(!rows.some(([label]) => label === '페이지'));
});

test('연도와 월은 임의의 1일을 붙이지 않고 일 단위 날짜는 시간대와 표시 설정을 지킨다', () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ['Asia/Seoul', 'America/Los_Angeles']) {
      process.env.TZ = zone;
      const preferences = { ...definitions.defaultPreferences, date_format: 'dd/mm/yyyy' };
      assert.equal(formatting.formatPartialDate({ value: '1991', precision: 'year' }, preferences), '1991');
      assert.equal(formatting.formatPartialDate({ value: '1991-11', precision: 'month' }, preferences), '1991-11');
      assert.equal(formatting.formatPartialDate({ value: '2024-01-01', precision: 'day' }, preferences), '01/01/2024');
      assert.equal(formatting.formatPartialDate({ value: 'Spring 1991', precision: 'text' }, preferences), 'Spring 1991');
    }
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
});

test('판본 행도 부분 날짜를 사용하며 출간 예정일은 실제 출간일과 구분한다', () => {
  const { StructureItemRow } = loadSource('src/features/detail/StructureContent.tsx', {}, {
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/scroll/DragScrollRail': { DragScrollRail: () => null },
    '../../components/ui': { OverflowText: ({ children }) => React.createElement('span', null, children) },
    '../../lib/format': formatting,
  });
  const row = (item) => renderToStaticMarkup(React.createElement(StructureItemRow, { item, preferences: definitions.defaultPreferences }));
  const html = row({ id: 'edition', title: 'Edition', publishers: ['Press', 'Other', 'Third'], pages: 240, released_at: { value: '1991-11', precision: 'month', basis: 'reported' } });
  assert.match(html, /1991-11/);
  // The line under the title comes from the edition's own fields, and an episode's from its season and number.
  assert.match(html, /Press · Other · 240페이지/);
  assert.match(row({ id: '9', title: '둘째 화', number: 2, season_number: 1, publishers: [], pages: null, released_at: null }), /S01E02/);
  assert.doesNotMatch(html, /1991-11-01|1991\.11\.01/);
  const rows = metadata.getDetailRows({ provider: 'national-library-korea', media_type: 'book', release_year: null, total: null,
    catalog: catalog({ edition: { published_at: { value: '2027-01', precision: 'month', basis: 'scheduled' } } }) }, preferences);
  assert.ok(rows.some(([label, value]) => label === '출간 예정' && value === '2027-01'));
});

test('출간 연도만 있는 검색 결과는 날짜로 승격하지 않고 상세의 명시적 연도 변경을 따른다', () => {
  const result = searchResult({ provider: 'yes24', id: 'year-seed', media_type: 'book',
    title: 'Year only', release_year: 1999, total: null, ...definitions.unloadedCatalogFacts('book') });
  for (const [detailYear, expected] of [[undefined, 1999], [2005, 2005], [null, null]]) {
    const model = models.createCatalogDetailModel({ preferences, library: [], result, detail: details({
      ...(detailYear === undefined ? {} : { release_year: detailYear }),
      catalog: catalog(null),
    }) });
    assert.equal(model.enrichedResult.release_year, expected);
    const rows = Object.fromEntries(model.rows);
    assert.equal(rows['출간 연도'], expected === null ? undefined : String(expected));
    assert.equal(rows['최초 출간'], undefined);
    assert.equal(rows['출간일'], undefined);
  }
  const publication = { edition: { published_at: { value: '2005-06', precision: 'month', basis: 'reported' } } };
  const model = models.createCatalogDetailModel({ preferences, library: [], result, detail: details({
    release_year: 2005, catalog: catalog(publication),
  }) });
  const rows = Object.fromEntries(model.rows);
  assert.equal(rows['출간일'], '2005-06');
  assert.equal(rows['출간 연도'], undefined);
});

test('작품 정보 칸의 날짜도 설정한 날짜 형식을 따르고, 일이 없는 날짜는 그대로 쓴다', () => {
  const dayFirst = { ...definitions.defaultPreferences, date_format: 'dd/mm/yyyy' };
  const rows = Object.fromEntries(metadata.getDetailRows({ provider: 'yes24', media_type: 'book', release_year: null, total: null,
    catalog: catalog({ first_published_at: { value: '1965-08', precision: 'month', basis: 'reported' },
      edition: { published_at: { value: '2021-01-22', precision: 'day', basis: 'reported' } } }) }, dayFirst));
  assert.equal(rows['출간일'], '22/01/2021');
  assert.equal(rows['최초 출간'], '1965-08');
});
