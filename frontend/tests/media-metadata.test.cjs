const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const formatting = loadSource('src/lib/format.ts');
const { mergeCatalog, getDetailRows } = loadSource('src/features/detail/detailMetadata.ts', {}, {
  '../../lib/mediaByline': loadSource('src/lib/mediaByline.ts'),
  '../../lib/format': formatting,
  '../../lib/mediaDefinitions': definitions,
});
const contributorFixture = JSON.parse(require('node:fs').readFileSync(require.resolve('../../backend/apps/media/catalog_contributors.fixture.json'), 'utf8'));
const byline = loadSource('src/lib/mediaByline.ts');
const { getSearchResultSummary } = loadSource('src/features/library/searchResultSummary.ts', {}, {
  '../../lib/mediaByline': byline,
  '../../lib/mediaDefinitions': definitions,
});

const overview = (fields) => ({ description: null, genres: [], rating: null, source_material: null, ...fields });
const unloaded = { catalog: definitions.emptyCatalog, provider: '', release_year: null, total: null };

test('the details replace the search result\'s overview whole, and until they come the search facts stay', () => {
  const search = { ...definitions.emptyCatalog, overview: overview({ description: '검색에서 받은 시놉시스', genres: ['드라마'] }) };
  assert.equal(mergeCatalog(search, undefined).overview.description, '검색에서 받은 시놉시스');
  assert.equal(mergeCatalog(search, definitions.emptyCatalog).overview.description, '검색에서 받은 시놉시스');
  const detail = mergeCatalog(search, { ...definitions.emptyCatalog, overview: overview({ description: '상세 시놉시스' }) }).overview;
  assert.equal(detail.description, '상세 시놉시스');
  assert.deepEqual([...detail.genres], []);
});

test('edition metadata survives sparse detail responses', () => {
  const catalog = (publication) => ({ ...definitions.emptyCatalog, publication });
  const merged = mergeCatalog(
    catalog({ edition: { format: '종이책', statement: '개정판' } }),
    catalog({ edition: { pages: { value: 300, unit: 'page', basis: 'reported' } } })
  );
  assert.equal(merged.publication.edition.format, '종이책');
  assert.equal(merged.publication.edition.statement, '개정판');
  assert.equal(merged.publication.edition.pages.value, 300);
});

test('native manga novels use publication labels without changing identity', () => {
  const item = { ...unloaded, media_type: 'manga', library_category: 'book', provider: 'anilist',
    catalog: { ...definitions.emptyCatalog, publication: {
      first_published_at: { value: '2026-01-01', precision: 'day', basis: 'reported' },
      status: { code: 'ongoing', source_text: 'RELEASING' }, work_format: 'NOVEL'
    } } };
  const rows = getDetailRows(item);
  assert.ok(rows.some(([label, value]) => label === '연재 상태' && value === '연재 중'));
  assert.ok(rows.some(([label, value]) => label === '형식' && value === '소설'));
  assert.ok(rows.some(([label]) => label === '출간 시작'));
  assert.ok(!rows.some(([label]) => label.includes('방영')));
  assert.equal(item.media_type, 'manga');
});

test('book details distinguish sales, binding and edition facts from the work classification', () => {
  const item = { ...unloaded, media_type: 'book', library_category: 'manga', provider: 'yes24',
    total: 999, catalog: { ...definitions.emptyCatalog, publication: { edition: {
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

test('people and companies are listed under their own roles', () => {
  const rowsFor = (provider, mediaType) => {
    const contributors = contributorFixture.find((item) => item.provider === provider && item.media_type === mediaType).expected;
    return Object.fromEntries(getDetailRows({ ...unloaded, media_type: mediaType, provider, catalog: { ...definitions.emptyCatalog, contributors } }));
  };
  const movie = rowsFor('tmdb', 'movie');
  assert.equal(movie['감독'], 'Director One');
  assert.equal(movie['각본'], 'Director One');
  assert.equal(movie['원작'], 'Novelist');
  assert.equal(movie['제작사'], 'Studio Films');
  const tv = rowsFor('tmdb', 'tv');
  assert.equal(tv['크리에이터'], 'Show Creator');
  assert.equal(tv['제작사'], 'Prod Co');
  assert.equal(tv['방송사'], 'Network TV');
  assert.equal(rowsFor('anilist', 'anime')['애니메이션 제작'], 'MAPPA');
  const game = rowsFor('igdb', 'game');
  assert.equal(game['개발사'], 'Self Publisher');
  assert.equal(game['배급사'], 'Self Publisher, Publisher Inc');
  assert.equal(game['기타 참여사'], 'Port House');
  const book = rowsFor('yes24', 'book');
  assert.equal(book['저자'], '미우라 켄타로 (원작), 스튜디오 가가 (그림)');
  assert.equal(book['감수'], '모리 코우지');
  const library = rowsFor('national-library-korea', 'book');
  assert.equal(library['저자'], 'J.K. 롤링, 미나리마 (그림)');
  assert.equal(library['번역'], '강동혁, 박넷');
});

test('a creator with an extra role is listed once', () => {
  const person = (name, roles, source_roles) => ({ person: { ref: null, name, native_name: null, image_url: null, external_url: null }, roles, source_roles, source: 'author' });
  const contributors = { ...definitions.emptyCatalog.contributors, people: { items: [person('홍길동', ['writer', 'artist', 'other'], ['글', '그림', '채색']), person('이기획', ['other'], ['기획'])], sources: { author: 'complete' }, availability: 'available' } };
  const rows = Object.fromEntries(getDetailRows({ ...unloaded, media_type: 'book', provider: 'yes24', catalog: { ...definitions.emptyCatalog, contributors } }));
  assert.equal(rows['저자'], '홍길동 (글·그림)');
  assert.equal(rows['기타 참여'], '이기획 (기획)');
});

test('a sparse detail keeps contributors it did not fetch and clears ones it confirmed empty', () => {
  const stored = contributorFixture.find((item) => item.provider === 'tmdb' && item.media_type === 'tv').expected;
  const base = { ...definitions.emptyCatalog, contributors: stored };
  const unrequested = { ...definitions.emptyCatalog };
  assert.equal(JSON.stringify(mergeCatalog(base, unrequested).contributors), JSON.stringify(stored));
  const emptied = { ...stored, people: { items: [], sources: { created_by: 'complete' }, availability: 'available' } };
  const merged = mergeCatalog(base, { ...definitions.emptyCatalog, contributors: emptied });
  assert.equal(merged.contributors.people.items.length, 0);
  assert.equal(merged.contributors.companies.items.length, 2);
  // A response that carries only production companies keeps the networks it did not include.
  const productionOnly = { ...stored, companies: { items: [{ name: 'New Prod', provider_id: '6', roles: ['production'], source: 'production_companies' }], sources: { production_companies: 'complete' }, availability: 'available' } };
  const partial = mergeCatalog(base, { ...definitions.emptyCatalog, contributors: productionOnly });
  assert.equal(partial.contributors.companies.items.map((item) => item.name).join(), 'Network TV,New Prod');
});

test('runtime rows name their scope and basis, and screen languages are original languages', () => {
  const rows = (mediaType, screen) => Object.fromEntries(getDetailRows({ ...unloaded, media_type: mediaType, provider: 'tmdb', catalog: { ...definitions.emptyCatalog, screen } }));
  const film = rows('movie', { runtime: { minutes: 141, scope: 'work', basis: 'reported' }, original_language: 'ko' });
  assert.equal(film['러닝 타임'], '141분');
  assert.ok(film['원어']);
  assert.equal(film['언어'], undefined);
  const series = rows('tv', { runtime: { minutes: 56, scope: 'episode', basis: 'sample' }, original_language: null });
  assert.equal(series['회당 러닝 타임'], '56분 (일부 회차 기준)');
  assert.equal(series['원어'], undefined);
});

test('game rows read platforms and version from the game facts', () => {
  const game = { platforms: ['PC', 'Switch'], version_title: 'Deluxe Edition', time_to_beat: null };
  const rows = Object.fromEntries(getDetailRows({ ...unloaded, media_type: 'game', provider: 'igdb', catalog: { ...definitions.emptyCatalog, game } }));
  assert.equal(rows['플랫폼'], 'PC, Switch');
  assert.equal(rows['에디션'], 'Deluxe Edition');
});

test('the play time section shows only when a time is known', () => {
  const { hasGameTimeToBeat } = loadSource('src/features/detail/MediaOverview.tsx');
  const withTimes = (time_to_beat) => ({ platforms: [], version_title: null, time_to_beat });
  assert.equal(hasGameTimeToBeat(withTimes({ hastily_seconds: null, normally_seconds: null, completely_seconds: null, sample_count: 4, basis: 'reported' })), false);
  assert.equal(hasGameTimeToBeat(withTimes({ hastily_seconds: null, normally_seconds: 3600, completely_seconds: null, sample_count: 4, basis: 'reported' })), true);
  assert.equal(hasGameTimeToBeat(withTimes(null)), false);
  assert.equal(hasGameTimeToBeat(withTimes({ hastily_seconds: 60, normally_seconds: null, completely_seconds: null, sample_count: 1, basis: 'reported' })), false);
});

test('game facts from the details replace the search result\'s whole', () => {
  const search = { ...definitions.emptyCatalog, game: { platforms: ['PC'], version_title: null, time_to_beat: null } };
  const times = { hastily_seconds: 3600, normally_seconds: null, completely_seconds: null, sample_count: 2, basis: 'reported' };
  const merged = mergeCatalog(search, { ...definitions.emptyCatalog, game: { platforms: ['PC', 'Switch'], version_title: null, time_to_beat: times } }).game;
  assert.equal(merged.platforms.join(), 'PC,Switch');
  assert.equal(merged.time_to_beat.hastily_seconds, 3600);
});

test('status rows read release codes in each kind\'s words and keep wording no code covers', () => {
  const screenRows = (media_type, status) => Object.fromEntries(getDetailRows({ ...unloaded, media_type, provider: 'tmdb', catalog: { ...definitions.emptyCatalog, screen: { status } } }));
  assert.equal(screenRows('tv', { code: 'ongoing', source_text: 'Returning Series' })['방영 상태'], '방영 중');
  assert.equal(screenRows('anime', { code: 'hiatus', source_text: 'HIATUS' })['방영 상태'], '휴재');
  assert.equal(screenRows('movie', { code: 'upcoming', source_text: 'Post Production' })['상태'], '개봉 예정');
  assert.equal(screenRows('movie', { code: null, source_text: 'Limbo' })['상태'], 'Limbo');
  assert.equal(screenRows('tv', null)['방영 상태'], undefined);
  const gameRows = (status) => Object.fromEntries(getDetailRows({ ...unloaded, media_type: 'game', provider: 'igdb', catalog: { ...definitions.emptyCatalog, game: { platforms: [], status } } }));
  assert.equal(gameRows({ code: 'ongoing', source_text: 'Early Access' })['출시 상태'], '앞서 해보기');
  assert.equal(gameRows({ code: null, source_text: 'Delisted' })['출시 상태'], 'Delisted');
});

test('broadcast rows read dates by precision, the AniList season, format and source, and the rating on its scale', () => {
  const screen = {
    format: 'TV', broadcast_season: { quarter: 'SPRING', year: 2024 },
    episode_count: 12, released_at: { value: '2024-04', precision: 'month', basis: 'reported' }, ended_at: { value: '2024-06-28', precision: 'day', basis: 'reported' }
  };
  const rows = Object.fromEntries(getDetailRows({ ...unloaded, media_type: 'anime', provider: 'anilist', release_year: 2024, catalog: {
    ...definitions.emptyCatalog, screen, overview: overview({ source_material: 'LIGHT_NOVEL', rating: { value: 82, scale: 100 } })
  } }));
  assert.equal(rows['방영 시작일'], '2024-04');
  assert.equal(rows['방영 종료일'], '2024-06-28');
  assert.equal(rows['시즌'], '2024 봄');
  assert.equal(rows['형식'], 'TV 시리즈');
  assert.equal(rows['원작'], '라이트 노벨 원작');
  assert.equal(rows['에피소드'], '12');
  assert.equal(rows['평균 점수'], '8.2 / 10');
  // TMDB has no format apart from the kind of work, so there is no row.
  const tmdb = Object.fromEntries(getDetailRows({ ...unloaded, media_type: 'tv', provider: 'tmdb', release_year: 2020, catalog: { ...definitions.emptyCatalog, screen: { format: null } } }));
  assert.equal(tmdb['형식'], undefined);
  assert.equal(tmdb['방영 시작일'], '2020');
});

test('unknown numeric facts are not displayed as invented totals', () => {
  for (const media_type of ['book', 'manga', 'game', 'movie', 'tv']) {
    const rows = getDetailRows({ ...unloaded, media_type });
    assert.ok(!rows.some(([, value]) => ['null', 'undefined', 'NaN', '0'].includes(value)));
  }
});

const authors = (names) => ({ people: { items: names.map((name) => ({ person: { name }, roles: ['author'] })) } });
// A book result whose authors come with its contributors, as every book provider's search sends them.
const searchResult = ({ catalog = {}, authors: names = ['Tatsuki Fujimoto'], provider = 'national-library-korea', ...overrides } = {}) => ({
  source: { provider, id: '1', url: '' }, media_type: 'book',
  classification: { automatic: 'manga', basis: 'goodsType' }, title: '체인소 맨 15', original_title: null, release_year: 2026,
  catalog: { contributors: authors(names), ...catalog }, ...overrides,
});

test('search summaries hide the selected category, provider and routine publication data', () => {
  for (const edition_statement of ['기타', '무선제본', '양장본', '양장', 'PDF', 'EPUB', 'Paperback', 'Hardcover', '일반판']) {
    const item = searchResult({ catalog: { publication: { edition: { format: '종이책', statement: edition_statement } } } });
    assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
  }
});

test('mixed search and differing categories retain the category distinction', () => {
  assert.equal(getSearchResultSummary(searchResult(), ''), '만화 · Tatsuki Fujimoto · 2026');
  assert.equal(getSearchResultSummary(searchResult({ classification: { automatic: 'book', basis: 'goodsType' } }), 'manga'), '도서 · Tatsuki Fujimoto · 2026');
  // A result shown in the tab it was opened from keeps that category.
  assert.equal(getSearchResultSummary(searchResult({ classification: { automatic: 'book', basis: 'goodsType' }, context_category: 'manga' }), 'manga'), 'Tatsuki Fujimoto · 2026');
});

test('search summaries keep meaningful edition differences without a separate row', () => {
  for (const edition_statement of ['개정판', '증보판', '큰글자도서', '큰 글씨 책', '합본', '축약판', 'Large Print', 'Revised Edition']) {
    const item = searchResult({ catalog: { publication: { edition: { format: '전자책', statement: edition_statement } } } });
    assert.equal(getSearchResultSummary(item, 'manga'), `${edition_statement} · Tatsuki Fujimoto · 2026`);
  }
});

test('search summaries show the provider when results mix providers', () => {
  const item = searchResult();
  assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
  assert.equal(getSearchResultSummary(item, 'manga', true), 'Tatsuki Fujimoto · 2026 · 국립중앙도서관');
});

test('title, edition and byline repetitions are removed ignoring spacing and case', () => {
  const item = searchResult({ title: 'THE HOBBIT (Revised Edition)', original_title: 'The Hobbit', authors: [],
    catalog: { publication: { edition: { statement: 'Revised  Edition' } } } });
  assert.equal(getSearchResultSummary(item, 'manga'), '2026');
  assert.equal(getSearchResultSummary(searchResult({ authors: ['합본'], catalog: { publication: { edition: { statement: '합본' } } } }), 'manga'), '합본 · 2026');
});

test('volume numbers remain meaningful without duplicating title numbers or matching partial digits', () => {
  const item = searchResult({ title: '체인소 맨', catalog: { publication: { edition: { volume_label: '15' } } } });
  assert.equal(getSearchResultSummary(item, 'manga'), '15권 · Tatsuki Fujimoto · 2026');
  item.title = '체인소 맨 15';
  assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
  item.catalog.publication.edition.volume_label = '1';
  assert.equal(getSearchResultSummary(item, 'manga'), '1권 · Tatsuki Fujimoto · 2026');
  item.title = '체인소 맨 08';
  item.catalog.publication.edition.volume_label = '8권';
  assert.equal(getSearchResultSummary(item, 'manga'), 'Tatsuki Fujimoto · 2026');
});

test('game expansions keep type and platforms but not a repeated edition title or raw type code', () => {
  const item = searchResult({ provider: 'igdb', classification: { automatic: 'game', basis: 'provider_type' }, media_type: 'game',
    title: 'Cyberpunk 2077: Ultimate Edition', authors: [],
    catalog: { game: { game_type: 'Bundle', version_title: 'Ultimate Edition', platforms: ['PC (Microsoft Windows)', 'PlayStation 5'] } } });
  assert.equal(getSearchResultSummary(item, 'game'), '번들 · PC (Microsoft Windows), PlayStation 5 · 2026');
  for (const game_type of ['Main Game', '3', '', null]) {
    item.catalog.game.game_type = game_type;
    assert.equal(getSearchResultSummary(item, 'game'), 'PC (Microsoft Windows), PlayStation 5 · 2026');
  }
  item.catalog.game.game_type = 'Expansion';
  assert.match(getSearchResultSummary(item, 'game'), /^확장팩 ·/);
});

test('video results hide a repeated original title but retain a different native title', () => {
  const item = searchResult({ provider: 'tmdb', media_type: 'movie', classification: { automatic: 'movie', basis: 'provider_type' },
    title: '기생충', original_title: '기생충', authors: [], release_year: 2019 });
  assert.equal(getSearchResultSummary(item, 'movie'), '2019');
  item.original_title = 'Parasite';
  assert.equal(getSearchResultSummary(item, 'movie'), 'Parasite · 2019');
});

test('the byline is the original title, else a game\'s platforms, else the creators but not translators', () => {
  const people = { people: { items: [
    { person: { name: '저자' }, roles: ['author'] }, { person: { name: '옮긴이' }, roles: ['translator'] }, { person: { name: '그림' }, roles: ['artist'] }] } };
  assert.equal(byline.getMediaByline({ title: '책', catalog: { contributors: people } }), '저자, 그림');
  assert.equal(byline.getMediaByline({ title: 'Game', catalog: { game: { platforms: ['PC', 'Switch', 'PS5', 'Xbox'] }, contributors: people } }), 'PC, Switch, PS5');
  assert.equal(byline.getMediaByline({ title: '장송의 프리렌', original_title: '葬送のフリーレン', catalog: { contributors: people } }), '葬送のフリーレン');
  assert.equal(byline.getMediaByline({ title: 'Dune', original_title: 'Dune' }), '');
});

test('empty metadata never adds placeholders and long text remains available to the tooltip', () => {
  assert.equal(getSearchResultSummary(searchResult({ authors: [], release_year: null }), 'manga'), '');
  const long = 'A long author name '.repeat(15).trim();
  assert.equal(getSearchResultSummary(searchResult({ authors: [long], release_year: null }), 'manga'), long);
});
