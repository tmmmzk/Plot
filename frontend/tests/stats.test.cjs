const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const korean = loadSource('src/lib/korean.ts');

const definitions = loadSource('src/lib/mediaDefinitions.ts');
// Values made inside the loaded module come from another realm.
const plain = (value) => JSON.parse(JSON.stringify(value));
const jsx = (type, props) => ({ type, props });
const runtime = { jsx, jsxs: jsx, Fragment: 'Fragment' };
const walk = (node, out = []) => {
  if (Array.isArray(node)) node.forEach((child) => walk(child, out));
  else if (node && typeof node === 'object') {
    if (typeof node.type === 'function') walk(node.type(node.props), out);
    else { out.push(node); walk(node.props?.children, out); }
  }
  return out;
};

// Plot's own backdrop colors, as DitherBackdrop has them.
const dither = { plotColors: ['#0e5381', '#7d9182', '#b7aa91', '#778a9c'].map((color) => ({ color, weight: 0.5 })) };

const row = (id, title, category, playthrough = 1) => ({
  id, scope: { playthrough, summary: null }, item: { title, classification: { effective: category }, images: { poster: { url: '' } } },
});

function panels(selectedMediaType = '__all_media_types__') {
  let states = [selectedMediaType, false];
  return loadSource('src/features/stats/StatsPanels.tsx', {}, {
    react: { useId: () => 'id', useMemo: (factory) => factory(), useState: () => [states.shift(), () => {}] },
    'react/jsx-runtime': runtime,
    '../../components/dialog/DialogFrame': { DialogFrame: 'DialogFrame' },
    '../../components/dialog/DialogPresence': { DialogPresence: 'DialogPresence' },
    '../../components/ui': { OverflowText: 'span' },
    '../../lib/librarySelectors': { getTrackingNumber: (entry) => entry.scope.playthrough },
    '../../lib/mediaDefinitions': definitions,
  });
}

test('통계 화면은 서버 집계를 차트에 빠짐없이 옮기고 순위는 서버 점수로 그린다', () => {
  const rescored = row(2, '다시 본 애니', 'anime', 2);
  const summary = {
    work_count: 3, completed_count: 1, average_score: 7.5, recorded_minutes: 90.4,
    status_counts: [
      { category: 'anime', status: 'completed', count: 1 },
      { category: 'anime', status: 'planned', count: 1 },
      { category: 'movie', status: 'planned', count: 1 },
    ],
    score_distribution: [{ category: 'anime', score_point: 9, count: 1 }, { category: 'movie', score_point: 6, count: 1 }],
    // A rewatch without a score yet keeps its earlier score; the library row only shows the work.
    score_ranking: [{ id: 2, score: 9 }, { id: 404, score: 8 }, { id: 3, score: 6 }],
  };
  let charts;
  const { StatsScreen } = loadSource('src/features/stats/StatsScreen.tsx', {}, {
    react: { lazy: () => (props) => { charts = props; return null; }, Suspense: ({ children }) => children, useMemo: (factory) => factory() },
    'react/jsx-runtime': runtime,
    '@tanstack/react-query': { useQuery: () => ({ data: summary, isLoading: false, error: null }), useQueryClient: () => ({}) },
    '../../api/activity': { getStatsReplay() {}, getStatsSummary() {} },
    '../../lib/mediaDefinitions': definitions,
    '../../lib/queryKeys': { queryKeys: { stats: { summary: ['stats', 'summary'] } } },
    './StatsPanels': { ScoreRankingPanel: 'ScoreRankingPanel', StatsSummaryCards: 'StatsSummaryCards' },
    '../../components/dither/DitherBackdrop': { DitherBackdrop: 'DitherBackdrop', plotColors: [] },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: 'FontAwesomeIcon' },
    '../../components/ui': { LoadingSpinner: 'LoadingSpinner', Notice: 'Notice', PageHeading: 'PageHeading', PageScreen: ({ as = 'section', utility: _utility, ...props }) => require('react').createElement(as, props) },
  });
  const library = new Map([[2, { ...rescored, score: null }], [3, row(3, '한 번 본 영화', 'movie')]]);

  const nodes = walk(StatsScreen({ entriesById: library, preferences: definitions.defaultPreferences }));

  assert.deepEqual(plain(charts.mediaRatio.map(({ key, value }) => [key, value])), [['movie', 1], ['anime', 2]]);
  assert.deepEqual(plain(charts.progressRatio.map(({ key, value }) => [key, value])), [['planned', 2], ['completed', 1]]);
  assert.deepEqual(plain(charts.mediaStatus.find((bar) => bar.name === '애니메이션')), { name: '애니메이션', in_progress: 0, planned: 1, completed: 1, paused: 0, dropped: 0 });
  assert.equal(charts.scoreDistribution[9].anime, 1);
  assert.equal(charts.scoreDistribution[6].movie, 1);
  // A record missing from the library is skipped; the shown score is the server's, not the library row's.
  const ranking = nodes.find((node) => node.type === 'ScoreRankingPanel').props.entries;
  assert.deepEqual(plain(ranking.map(({ record, score }) => [record.id, score])), [[2, 9], [3, 6]]);
});

test('최고 평점은 분야를 거른 뒤 10개로 자르고 같은 점수는 같은 순위로 보인다', () => {
  const entries = Array.from({ length: 12 }, (_, index) => ({ record: row(index + 1, `작품 ${index + 1}`, index < 11 ? 'anime' : 'movie'), score: index < 2 ? 10 : 9 - index / 10 }));
  const { ScoreRankingPanel } = panels('anime');

  const nodes = walk(ScoreRankingPanel({ entries }));

  const rows = nodes.filter((node) => node.type === 'li');
  assert.equal(rows.length, 10);
  const titles = nodes.filter((node) => node.props?.tooltip).map((node) => node.props.tooltip);
  assert.equal(titles.length, 10);
  assert.ok(!titles.includes('작품 12'));
  const ranks = nodes.filter((node) => node.type === 'span' && node.props.className === 'rank').map((node) => node.props['aria-label']);
  assert.deepEqual(plain(ranks.slice(0, 3)), ['1위', '1위', '2위']);
  assert.equal(nodes.find((node) => node.type === 'button').props['aria-label'], '최고 평점 작품 11개 보기');
});

test('Replay는 서버 색으로 배경을 만들고, 그해 있는 기록만 큰 숫자 줄로 꺼낸다', () => {
  const model = loadSource('src/features/stats/replayModel.ts', {}, { '../../components/dither/DitherBackdrop': dither, '../../lib/korean': korean });
  const replay = {
    year: 2025,
    palette: [{ color: '#aa0000', weight: 1 }, { color: 'not a color', weight: 0.8 }, { color: '#00AA00', weight: 0.4 }],
    highlights: {
      quickest: { media_id: 1, days: 1, amount: 12, unit: 'episode' },
      longest: null,
      longest_wait: { media_id: 2, days: 365 },
      change_of_heart: { media_id: 3, before: 9, after: 6 },
      longest_game: { media_id: 4, hours: 40.25 },
      rewatched: [{ media_id: 5, playthrough: 2, first_year: 2022 }],
      reunion: { media_id: 5, first_year: 2022 },
      dropped: [],
      most_time: { media_id: 6, minutes: 3600, amount: 60, unit: 'episode' },
    },
    eras: { release_years: [{ year: 1988, count: 1 }, { year: 2024, count: 2 }, { year: 2025, count: 3 }] },
  };

  // Too few colors of its own are padded with Plot's at half weight, never repeating one.
  const palette = plain(model.replayPalette(replay));
  assert.deepEqual(palette.slice(0, 2), [{ color: '#aa0000', weight: 1 }, { color: '#00AA00', weight: 0.4 }]);
  assert.deepEqual([palette.length, palette[2].weight], [3, 0.5]);
  const records = plain(model.replayRecords(replay, 'ko-KR'));
  // The records added later come last, so they give way to the others.
  assert.deepEqual(records.map((record) => record.key), ['quickest', 'wait', 'heart', 'game', 'rewatched', 'mostTime', 'reunion']);
  assert.deepEqual([records[0].value, records[0].unit, records[0].detail], ['1', '일', '12화']);
  assert.deepEqual([records[2].value, records[2].sentence], [['9.0', '6.0'], '다시 생각해 본 작품']);
  assert.equal(records[3].value, '40.3');
  // A length reads in hours from an hour up, with the episodes beside it.
  assert.deepEqual([records[5].value, records[5].unit, records[5].detail], ['60', '시간', '60화']);
  assert.deepEqual([records[6].value, records[6].unit, records[6].detail], ['3', '년 만', '2022년에 처음']);
  // 38 years in columns of two; the year looked back on ends the last one.
  const columns = plain(model.releaseColumns(replay));
  assert.equal(columns.length, 19);
  assert.deepEqual([columns[0], columns.at(-1)], [{ from: 1988, to: 1989, count: 1 }, { from: 2024, to: 2025, count: 5 }]);
  assert.equal(model.difference(39, 16), '작년보다 +23');
  assert.equal(model.difference(5, 0), null);
  assert.deepEqual(plain(model.animeSeasons).map((season) => season.name), ['겨울', '봄', '여름', '가을']);
});

test('Replay 분야는 서버가 찾은 변화를 문장으로 옮기고, 시각은 말하는 대로 읽는다', () => {
  const model = loadSource('src/features/stats/replayModel.ts', {}, { '../../components/dither/DitherBackdrop': dither, '../../lib/korean': korean });
  const label = (key) => ({ anime: '애니메이션', movie: '영화', book: '도서' })[key] ?? key;
  const view = (rows, kind, key = null, previousKey = null) => plain(model.categoryView({
    categories: rows.map(([key, count, previous_count]) => ({ key, count, previous_count })),
    category_trend: kind && { kind, key, previous_key: previousKey },
  }, label));
  const beside = [['anime', 6, 1], ['movie', 4, 4], ['book', 0, 2]];
  const changed = view(beside, 'first_changed', 'anime', 'movie');
  assert.deepEqual([changed.lead, changed.grown], ['올해는 영화보다 애니메이션을 더 많이 봤어요', 'anime']);
  // Beside last year a category finished only then stays, with its share of last year.
  assert.deepEqual(changed.rows.map((row) => [row.label, row.count, row.previous, row.previousShare]), [['애니메이션', 6, 1, 1 / 7], ['영화', 4, 4, 4 / 7], ['도서', 0, 2, 2 / 7]]);
  assert.deepEqual(
    [['started', 'movie'], ['grew', 'movie'], ['still_mostly', 'anime'], ['still_first', 'anime'], ['similar']].map(([kind, key]) => view(beside, kind, key).lead),
    ['작년엔 없던 영화를 새로 즐겼어요', '작년보다 영화를 더 자주 찾았어요', '올해도 애니메이션이 대부분이었어요', '작년에 이어 올해도 애니메이션이 1위예요', '작년과 크게 다르지 않았어요']
  );
  // Only a change marks its category.
  assert.equal(view(beside, 'still_first', 'anime').grown, null);
  // Alone, the year's own categories, five at most.
  const alone = [['anime', 3, null], ['movie', 2, null], ['tv', 2, null], ['book', 1, null], ['manga', 1, null], ['comic', 1, null]];
  assert.deepEqual(
    [['mostly', 'movie'], ['first', 'anime'], ['spread']].map(([kind, key]) => view(alone, kind, key).lead),
    ['올해는 영화가 대부분이었어요', '올해는 애니메이션을 가장 많이 봤어요', '여러 분야를 고루 즐겼어요']
  );
  assert.deepEqual([view(alone, 'first', 'anime').rows.length, view(alone, 'first', 'anime').rows[0].previousShare], [5, null]);
  // Beside last year every category is listed, so one finished only then is not cut off.
  assert.equal(view([...alone.slice(0, 5).map(([key, count]) => [key, count, 0]), ['game', 0, 6]], 'similar').rows.length, 6);
  assert.equal(view([], null), null);
  assert.deepEqual([0, 3, 9, 12, 15, 21].map(model.hourName), ['밤 12시', '새벽 3시', '오전 9시', '낮 12시', '오후 3시', '밤 9시']);
});

test('Replay 첫 문장은 연도 없이, 시간이 있을 때만 시간을 말한다', () => {
  const model = loadSource('src/features/stats/replayModel.ts', {}, { '../../components/dither/DitherBackdrop': dither, '../../lib/korean': korean });
  const year = (completed, minutes, activeDays = 0) => ({
    year: 2025, completed_count: completed, recorded_minutes: minutes, activity: { active_days: activeDays },
  });

  assert.equal(model.replaySentence(year(39, 12_300), true, 'ko-KR'), '39편을 끝내고, 205시간을 보냈어요');
  assert.equal(model.replaySentence(year(2, 45), false, 'ko-KR'), '2편을 끝내고, 45분을 보냈어요');
  // Only books and games finished: no time to tell.
  assert.equal(model.replaySentence(year(3, 0.2), true, 'ko-KR'), '3편을 끝냈어요');
  assert.equal(model.replaySentence(year(0, 0, 4), false, 'ko-KR'), '4일 동안 기록했어요');
  assert.equal(model.replaySentence(year(0, 0), true, 'ko-KR'), '아직 남긴 기록이 없어요');
  assert.equal(model.replaySentence(year(0, 0), false, 'ko-KR'), '남긴 기록이 없어요');
});

test('Replay는 작품마다 가장 최근 회차의 라이브러리 줄로 그린다', () => {
  const model = loadSource('src/features/stats/replayModel.ts', {}, { '../../components/dither/DitherBackdrop': dither, '../../lib/korean': korean });
  const rows = new Map([[1, row(1, '첫 회차', 'movie')], [2, row(2, '두 번째 회차', 'movie', 2)], [3, row(3, '다른 작품', 'anime')]]);
  rows.get(1).item.id = 10; rows.get(2).item.id = 10; rows.get(3).item.id = 11;

  const works = model.libraryWorks(rows);

  assert.equal(works.get(10).item.title, '두 번째 회차');
  assert.equal(works.get(11).item.title, '다른 작품');
});
