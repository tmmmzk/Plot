const { test } = require('node:test');
const assert = require('node:assert/strict');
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
const season = loadSource('src/features/detail/seasonOverview.ts');
const { createCatalogDetailModel, createLibraryDetailModel } = loadSource('src/features/detail/detailModels.ts', {}, {
  '../../lib/librarySelectors': selectors,
  './detailMetadata': metadata,
  './seasonOverview': season
});

function entry(overrides = {}) {
  return {
    id: 1, media_id: 10, title: 'Series', poster_url: '/series.jpg', media_type: 'tv',
    season_number: null, parent_entry_id: null, playthrough: 1, updated_at: '2026-01-01T00:00:00Z',
    catalog: definitions.emptyMediaMetadata.catalog, studios: [], creators: [], ...overrides
  };
}

test('라이브러리 상세 표시 모델은 선택 시즌의 메타데이터와 기록을 함께 계산한다', () => {
  const parent = entry();
  const seasonRecord = entry({ id: 2, season_number: 2, parent_entry_id: 1, playthrough: 2 });
  const model = createLibraryDetailModel({
    baseStructureLoading: false,
    effectiveGroup: '2',
    events: [{ id: 1, entry_id: 2 }],
    initialSeason: '2',
    item: parent,
    structure: { groups: [{ id: '2', number: 2, title: '두 번째 시즌', poster_url: '/s2.jpg', release_date: '2026-01-01', item_count: 8 }], items: [], related: [] },
    trackings: [parent, seasonRecord]
  });
  assert.equal(model.isSeasonDetail, true);
  assert.equal(model.displayItem.title, 'Series · 두 번째 시즌');
  assert.equal(model.displayItem.poster_url, '/s2.jpg');
  assert.equal(model.latest.id, 2);
  assert.equal(model.visibleEvents.length, 1);
});

test('카탈로그 표시 모델은 검색 초기 데이터와 상세 응답을 보존해 합친다', () => {
  const result = {
    provider_key: 'tmdb', provider_id: '10', provider_name: 'TMDB', media_type: 'tv',
    title: 'Series', subtitle: '', year: 2020, poster_url: '/series.jpg', external_url: '', total: 10,
    raw: { search: true }, metadata: { description: '검색 설명', catalog: definitions.emptyMediaMetadata.catalog, studios: [], creators: [] }
  };
  const model = createCatalogDetailModel({
    detail: { raw: { detail: true }, metadata: { average_score: 80 }, artwork_point_color: '' },
    initialSeason: undefined,
    library: [],
    result
  });
  assert.equal(model.displayMetadata.description, '검색 설명');
  assert.equal(model.displayMetadata.average_score, 80);
  assert.equal(model.enrichedResult.raw.search, true);
  assert.equal(model.enrichedResult.raw.detail, true);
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
