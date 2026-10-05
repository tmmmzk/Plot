const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const format = loadSource('src/lib/format.ts');
const selectors = loadSource('src/lib/librarySelectors.ts', {}, {
  './format': format,
  './mediaDefinitions': definitions
});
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
const titleFixture = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_titles.fixture.json'), 'utf8'));

test('상세 카테고리는 사용자 최종 분류를 표시하고 자동 분류가 없는 카탈로그는 원래 유형을 표시한다', () => {
  const item = { catalog: definitions.emptyCatalog, provider: 'yes24', media_type: 'book', release_year: null, total: null, library_category: '' };
  assert.deepEqual(Array.from(metadata.getDetailRows(item)[0]), ['카테고리', '도서']);
  assert.deepEqual(Array.from(metadata.getDetailRows({ ...item, classification: { automatic: 'book', override: 'manga', effective: 'manga' } })[0]), ['카테고리', '만화']);
});

test('카탈로그 원제는 API의 명시적인 필드만 사용하고 표시 부제는 그대로 보존한다', () => {
  for (const example of titleFixture) {
    const result = {
      provider_key: example.provider, media_type: example.media_type, title: 'Title',
      subtitle: example.subtitle, original_title: example.original_title,
      ...definitions.unloadedCatalogFacts(example.media_type)
    };
    const model = createCatalogDetailModel({ result, library: [] });
    assert.equal(model.enrichedResult.original_title, example.original_title);
    assert.equal(model.enrichedResult.subtitle, example.subtitle);
    const related = definitions.relatedToSearchResult({
      source: { id: '1', url: '' }, title: 'Title', subtitle: example.subtitle, original_title: example.original_title,
      media_type: example.media_type, release_year: null
    }, example.provider);
    assert.equal(related.original_title, example.original_title);
    assert.equal(related.subtitle, example.subtitle);
  }
  const result = { provider_key: 'tmdb', media_type: 'movie', title: 'Title', subtitle: 'Display', original_title: 'Verified original', ...definitions.unloadedCatalogFacts('movie') };
  const updated = createCatalogDetailModel({ result, library: [], detail: { original_title: 'New original' } });
  assert.equal(updated.enrichedResult.original_title, 'New original');
  const unknown = createCatalogDetailModel({ result, library: [], detail: { original_title: null } });
  assert.equal(unknown.enrichedResult.original_title, 'Verified original');
});

test('카탈로그 헤더는 저자나 판본 문구를 원제로 표시하지 않고 상세 원제를 표시한다', () => {
  let detail;
  const { CatalogDetailScreen } = loadSource('src/features/detail/CatalogDetailScreen.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/ui': { ActionButton: ({ children }) => React.createElement('button', null, children) },
    '../../components/dialog/DialogPresence': { DialogPresence: ({ children }) => children },
    '../../lib/mediaDefinitions': definitions,
    './detailModels': { createCatalogDetailModel },
    './useDetailData': { useCatalogDetailData: () => ({ detailQuery: { data: detail }, structureQuery: {} }) },
    './MediaOverview': { MediaHero: ({ originalTitle }) => React.createElement('header', null, originalTitle) }
  });
  const result = { provider_key: 'yes24', media_type: 'book', title: 'Book', subtitle: 'Writer', original_title: null, ...definitions.unloadedCatalogFacts('book') };
  const props = { result, library: [], preferences: definitions.defaultPreferences };
  let renderer;
  act(() => { renderer = create(React.createElement(CatalogDetailScreen, props)); });
  assert.equal(renderer.root.findByType('header').children.length, 0);
  detail = { original_title: 'Confirmed original', ...definitions.unloadedCatalogFacts('book') };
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
    events: [{ id: 1, entry_id: 2 }],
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
    '../../components/ui': { IconButton: passthrough, Notice: passthrough, OverflowText: passthrough },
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

test('카탈로그 표시 모델은 상세가 오면 상세의 사실과 분류를 쓰고, 상세에 없는 이미지는 검색 것을 쓴다', () => {
  const result = {
    provider_key: 'tmdb', provider_id: '10', provider_name: 'TMDB', media_type: 'tv',
    title: 'Series', subtitle: '', year: 2020, poster_url: '/series.jpg', external_url: '', total: 10,
    classification: { automatic: 'tv', basis: 'provider_type' }, backdrop_url: '/search-backdrop.jpg', progress_unit: 'episode',
    catalog: { ...definitions.emptyCatalog, overview: { description: '검색 설명', genres: [], rating: null, source_material: null } }
  };
  const detail = {
    classification: { automatic: 'anime', basis: 'genres' }, backdrop_url: '', progress_unit: 'episode', artwork_point_color: '',
    catalog: { ...definitions.emptyCatalog, overview: { description: '상세 설명', genres: ['애니메이션'], rating: { value: 8, scale: 10 }, source_material: null } }
  };
  const model = createCatalogDetailModel({ detail, initialSeason: undefined, library: [], result });
  assert.equal(model.displayCatalog.overview.description, '상세 설명');
  assert.equal(model.displayCatalog.overview.rating.value, 8);
  // The details see more of the work than a search result, so adding files it under their category.
  assert.equal(model.enrichedResult.classification.automatic, 'anime');
  assert.equal(model.enrichedResult.backdrop_url, '/search-backdrop.jpg');
  // Until the details come, the search facts show.
  assert.equal(createCatalogDetailModel({ library: [], result }).displayCatalog.overview.description, '검색 설명');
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
