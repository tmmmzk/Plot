const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const preferences = definitions.defaultPreferences;
const format = loadSource('src/lib/format.ts');
const selectors = loadSource('src/lib/librarySelectors.ts', {}, {
  './format': format,
  './mediaDefinitions': definitions
});
const byline = loadSource('src/lib/mediaByline.ts');
const metadata = loadSource('src/features/detail/detailMetadata.ts', {}, {
  '../../lib/format': format,
  '../../lib/mediaDefinitions': definitions
});
const season = loadSource('src/features/detail/seasonOverview.ts', {}, { '../../lib/mediaDefinitions': definitions });
const { createCatalogDetailModel, createLibraryDetailModel } = loadSource('src/features/detail/detailModels.ts', {}, {
  '../../lib/mediaDefinitions': definitions,
  '../../lib/librarySelectors': selectors,
  './detailMetadata': metadata,
  './seasonOverview': season
});
// A catalog screen's work as another screen hands it over, before its details arrive.
const catalogResult = ({ provider = 'tmdb', id = '1', ...fields }) => definitions.summaryToSearchResult({
  title: 'Title', original_title: null, media_type: 'movie', release_year: null,
  source: { provider, id, url: '' }, images: { poster: { url: '' } }, ...fields
});
const titleFixture = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_titles.fixture.json'), 'utf8'));

test('상세 카테고리는 사용자 최종 분류를 표시하고 자동 분류가 없는 카탈로그는 원래 유형을 표시한다', () => {
  const item = { catalog: definitions.emptyCatalog, provider: 'yes24', media_type: 'book', release_year: null, total: null, library_category: '' };
  assert.deepEqual(Array.from(metadata.getDetailRows(item, preferences)[0]), ['카테고리', '도서']);
  assert.deepEqual(Array.from(metadata.getDetailRows({ ...item, classification: { automatic: 'book', override: 'manga', effective: 'manga' } }, preferences)[0]), ['카테고리', '만화']);
});

test('카탈로그 원제는 API의 명시적인 필드만 사용하고 표시 부제는 그대로 보존한다', () => {
  for (const example of titleFixture) {
    const result = catalogResult({ provider: example.provider, media_type: example.media_type, original_title: example.original_title });
    const model = createCatalogDetailModel({ preferences, result, library: [] });
    assert.equal(model.enrichedResult.original_title, example.original_title);
    assert.equal(result.source.provider, example.provider);
  }
  const result = catalogResult({ original_title: 'Verified original' });
  const detailImages = { backdrop: { url: '' }, point_color: '' };
  const updated = createCatalogDetailModel({ preferences, result, library: [], detail: { original_title: 'New original', images: detailImages } });
  assert.equal(updated.enrichedResult.original_title, 'New original');
  const unknown = createCatalogDetailModel({ preferences, result, library: [], detail: { original_title: null, images: detailImages } });
  assert.equal(unknown.enrichedResult.original_title, 'Verified original');
});

test('다른 화면에서 연 카탈로그 작품은 상세가 준 미리보기로 부제를 만든다', () => {
  // Opened from an address or another work, the result has no preview of its own.
  const result = catalogResult({ media_type: 'book', provider: 'yes24' });
  assert.equal(byline.getMediaByline(createCatalogDetailModel({ preferences, result, library: [] }).enrichedResult), '');
  const detail = { images: { backdrop: { url: '' }, point_color: '' }, catalog: definitions.emptyCatalog, preview: { ...definitions.emptyPreview, creators: ['저자'] } };
  assert.equal(byline.getMediaByline(createCatalogDetailModel({ preferences, result, library: [], detail }).enrichedResult), '저자');
});

test('카탈로그 헤더는 저자나 판본 문구를 원제로 표시하지 않고 상세 원제를 표시한다', () => {
  let detail;
  const { CatalogDetailScreen } = loadSource('src/features/detail/CatalogDetailScreen.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/ui': { ActionButton: ({ children }) => React.createElement('button', null, children), DetailSection: 'section' },
    '../../components/dialog/DialogPresence': { DialogPresence: ({ children }) => children },
    '../../lib/mediaDefinitions': definitions,
    './detailModels': { createCatalogDetailModel },
    './characterPresentation': loadSource('src/features/detail/characterPresentation.ts'),
    './useDetailData': { useCatalogDetailData: () => ({ detailQuery: { data: detail }, structureQuery: {} }) },
    './MediaOverview': { MediaHero: ({ originalTitle }) => React.createElement('header', null, originalTitle) }
  });
  const result = catalogResult({ provider: 'yes24', media_type: 'book', title: 'Book' });
  const props = { result, library: [], preferences: definitions.defaultPreferences };
  let renderer;
  act(() => { renderer = create(React.createElement(CatalogDetailScreen, props)); });
  assert.equal(renderer.root.findByType('header').children.length, 0);
  detail = { original_title: 'Confirmed original', images: { backdrop: { url: '' }, point_color: '' }, ...definitions.unloadedCatalogFacts('book') };
  act(() => { renderer.update(React.createElement(CatalogDetailScreen, props)); });
  assert.deepEqual(renderer.root.findByType('header').children, ['Confirmed original']);
  act(() => { renderer.unmount(); });
});

const work = (overrides = {}) => ({
  id: 10, title: 'Series', media_type: 'tv', release_year: 2020, progress_unit: 'episode',
  classification: { automatic: 'tv', override: null, effective: 'tv' },
  source: { provider: 'tmdb', id: '10', url: '', supports_refresh: true }, catalog: definitions.emptyCatalog,
  images: { poster: { url: '/series.jpg', default_url: '/series.jpg', custom: false }, backdrop: { url: '', default_url: '', custom: false, focus: { x: 0.5, y: 0.5 } }, point_color: '' },
  ...overrides
});
function record(overrides = {}, scope = {}) {
  return {
    id: 1, status: 'planned', score: null, notes: '', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    progress: { value: 0, total: null, unit: 'episode' }, dates: { started: null, finished: null },
    ...overrides,
    scope: { kind: 'work', playthrough: 1, season_number: null, parent_id: null, season: null, summary: null, ...scope }
  };
}

test('라이브러리 상세 표시 모델은 선택 시즌의 메타데이터와 기록을 함께 계산한다', () => {
  const parent = record({ progress: { value: 3, total: 10, unit: 'episode' } });
  const seasonRecord = record({ id: 2 }, { kind: 'season', season_number: 2, parent_id: 1, playthrough: 2 });
  const model = createLibraryDetailModel({
    baseStructureLoading: false,
    effectiveGroup: '2',
    events: [{ id: 1, record: { id: 2 } }],
    initialSeason: '2',
    item: work(),
    records: [parent, seasonRecord],
    structure: { groups: [{ id: '2', number: 2, title: '두 번째 시즌', poster_url: '/s2.jpg', released_at: { value: '2026-01-01', precision: 'day', basis: 'reported' }, item_count: 8 }], items: [], related: [] }
  });
  assert.equal(model.isSeasonDetail, true);
  assert.equal(model.displayItem.title, 'Series · 두 번째 시즌');
  assert.equal(model.displayItem.images.poster.url, '/s2.jpg');
  assert.equal(model.latest.id, 2);
  // Season records are added under the series record.
  assert.equal(model.seriesRecord.id, 1);
  assert.equal(model.visibleEvents.length, 1);
  assert.equal(model.facts.season_title, '두 번째 시즌');
  assert.equal(model.facts.total, 8);

  const series = createLibraryDetailModel({ baseStructureLoading: false, effectiveGroup: '', events: [], item: work(), records: [parent, seasonRecord] });
  assert.equal(series.latest.id, 1);
  assert.equal(series.facts.total, 10);
  assert.deepEqual([...series.visibleRecords.map((item) => item.id)], [1]);
});

test('TV 부모 카드의 대표 시즌과 회차는 추가 기록 목록 없이 API 범위만으로 표시된다', () => {
  const parent = record({ status: 'in_progress', progress: { value: 2, total: 4, unit: 'episode' } },
    { kind: 'season_summary', playthrough: 3, summary: { entry_id: 20, season_number: 0, playthrough: 2 } });
  const passthrough = ({ children }) => React.createElement(React.Fragment, null, children);
  const { LibraryRecordsSection } = loadSource('src/features/detail/LibraryRecordsSection.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../../components/scroll/DragScrollRail': { DragScrollRail: passthrough },
    '../../components/poster/PosterLayout': loadSource('src/components/poster/PosterLayout.tsx', {}, {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    }),
    '../../components/ui': { DetailSection: passthrough, IconButton: passthrough, Notice: passthrough, OverflowText: passthrough },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../lib/format': format, '../../lib/librarySelectors': selectors, '../../lib/mediaDefinitions': definitions
  });
  let renderer;
  act(() => { renderer = create(React.createElement(LibraryRecordsSection, {
    item: work(), records: [parent], preferences: definitions.defaultPreferences, isGame: false,
    onCreate() {}, onEdit() {}, onOpenActivity() {}
  })); });
  const heading = renderer.root.findByType('header');
  assert.deepEqual(heading.findByType('span').children, ['시즌 ', '0']);
  assert.deepEqual(heading.findByType('strong').children, ['진행 중', ' · ', '2', '회차']);
  act(() => { renderer.unmount(); });
});

test('카탈로그 표시 모델은 상세의 사실과 분류만 쓰고, 상세에 없는 이미지는 검색 것을 쓴다', () => {
  const result = {
    title: 'Series', original_title: null, media_type: 'tv', release_year: 2020, source: { provider: 'tmdb', id: '10', url: '' },
    images: { poster: { url: '/series.jpg' }, backdrop: { url: '/search-backdrop.jpg' } }, total: 10,
    classification: { automatic: 'tv', basis: 'provider_type' }, progress_unit: 'episode',
    preview: { ...definitions.emptyPreview, creators: ['감독'] }
  };
  const detail = {
    classification: { automatic: 'anime', basis: 'genres' }, images: { backdrop: { url: '' }, point_color: '' }, progress_unit: 'episode',
    catalog: { ...definitions.emptyCatalog, overview: { description: '상세 설명', genres: ['애니메이션'], rating: { value: 8, scale: 10 }, source_material: null } }
  };
  const model = createCatalogDetailModel({ preferences, detail, initialSeason: undefined, library: [], result });
  assert.equal(model.displayCatalog.overview.description, '상세 설명');
  assert.equal(model.displayCatalog.overview.rating.value, 8);
  // The details see more of the work than a search result, so adding files it under their category.
  assert.equal(model.enrichedResult.classification.automatic, 'anime');
  assert.equal(model.enrichedResult.images.backdrop.url, '/search-backdrop.jpg');
  // A search result only previews its card, so until the details come no facts show.
  assert.equal(createCatalogDetailModel({ preferences, library: [], result }).displayCatalog, definitions.emptyCatalog);
});

test('기록 이름은 작품을 즐기는 방식을 따르고, 만화와 코믹도 독서 기록이다', () => {
  const named = Object.fromEntries(['movie', 'tv', 'anime', 'book', 'manga', 'comic', 'game', 'boardgame']
    .map((type) => [type, selectors.getRecordSectionLabel(type)]));
  assert.deepEqual(named, {
    movie: '시청 기록', tv: '시청 기록', anime: '시청 기록',
    book: '독서 기록', manga: '독서 기록', comic: '독서 기록',
    game: '플레이 기록', boardgame: '플레이 기록',
  });
});
