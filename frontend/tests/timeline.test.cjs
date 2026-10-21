const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

const format = loadSource('src/lib/format.ts');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const korean = loadSource('src/lib/korean.ts');
const activityText = loadSource('src/features/tracking/activityText.ts', {}, {
  '../../lib/format': format,
  '../../lib/korean': korean,
  '../../lib/mediaDefinitions': definitions,
  '../../lib/librarySelectors': loadSource('src/lib/librarySelectors.ts', {}, { './format': format, './mediaDefinitions': definitions }),
});
const preferences = { ...definitions.defaultPreferences, locale: 'ko-KR', time_format: '24h' };

// A series watched over one evening: two episodes of its first season, then a note on the work's second playthrough.
const harbor = {
  id: 7, slug: 'night-harbor', title: '밤의 항구', original_title: null, media_type: 'tv', release_year: 2024,
  source: { provider: 'tmdb', id: '700', url: '' }, images: { poster: { url: '/images/media/7/poster/work' } },
  classification: { automatic: 'tv', override: null, effective: 'tv' }, progress_unit: 'episode',
};
const seasonRecord = { id: 30, playthrough: 1, season_number: 1, season: { title: '시즌 1', poster_url: '/images/media/7/season/1' } };
const workRecord = { id: 31, playthrough: 2, season_number: null, season: null };
const watch = (number) => ({
  id: `episode-${number}`, activity_key: 'episode:30:evening', kind: 'episode', item_id: 7, record: seasonRecord,
  episode: { number, title: `${number}화 제목` }, change: null, occurred_on: '2026-10-05', occurred_at: `2026-10-05T12:0${number}:00Z`,
});
const note = {
  id: 'activity-90', activity_key: 'event:90', kind: 'notes_changed', item_id: 7, record: workRecord,
  episode: null, change: { before: false, after: true }, occurred_on: '2026-10-05', occurred_at: '2026-10-05T13:00:00Z',
};

function renderTimeline(timeline) {
  const opened = [];
  const jsx = (type, props) => ({ type, props });
  const { TimelineScreen } = loadSource('src/features/timeline/TimelineScreen.tsx', {}, {
    react: { useMemo: (factory) => factory() },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@tanstack/react-query': { useQuery: () => ({ data: timeline, isLoading: false, error: null }) },
    '../../api/activity': { getTimeline() {} },
    '../../components/ui': { LoadingSpinner: 'LoadingSpinner', Notice: 'Notice', OverflowText: 'span', PageHeading: 'PageHeading', PageScreen: ({ as = 'section', utility: _utility, ...props }) => require('react').createElement(as, props) },
    '../../lib/format': format,
    '../../lib/korean': korean,
    '../../lib/mediaDefinitions': definitions,
    '../../lib/queryKeys': { queryKeys: { timeline: ['timeline'] } },
    '../tracking/activityText': activityText,
    './ActivityHeatmap': () => null,
  });
  const walk = (node, out = []) => {
    if (Array.isArray(node)) node.forEach((child) => walk(child, out));
    else if (node && typeof node === 'object') {
      if (typeof node.type === 'function') walk(node.type(node.props), out);
      else { out.push(node); walk(node.props?.children, out); }
    }
    return out;
  };
  const nodes = walk(TimelineScreen({ onOpenWork: (item, season) => opened.push([item.slug, season]), preferences }));
  return { nodes, opened, buttons: nodes.filter((node) => node.type === 'button') };
}

test('타임라인은 활동을 작품 목록의 작품과 묶고 시즌 기록은 시즌 포스터와 시즌 상세로 연다', () => {
  const view = renderTimeline({
    items: [harbor], records: [note, watch(2), watch(1)],
    months: [{ month: '2026-10', activity_count: 2, work_count: 1, episode_count: 2 }],
  });
  const labels = view.buttons.map((button) => button.props['aria-label']);
  assert.deepEqual(labels, ['밤의 항구, 노트를 수정했어요, 상세 보기', '밤의 항구, 시즌 1 1화부터 2화까지 봤어요, 상세 보기']);
  const posters = view.nodes.filter((node) => node.type === 'img').map((node) => node.props.src);
  assert.deepEqual(posters, ['/images/media/7/poster/work', '/images/media/7/season/1']);
  view.buttons.forEach((button) => button.props.onClick());
  assert.deepEqual(view.opened, [['night-harbor', null], ['night-harbor', 1]]);
  const summary = view.nodes.find((node) => node.type === 'header' && node.props.className === 'monthHeader');
  assert.equal(summary.props.children[1].props.children, '활동 2건 · 작품 1개 · 에피소드 2편');
});

test('활동 문구는 변경 전후 값만 읽고, 메모는 있었는지만 본다', () => {
  const series = { media_type: 'anime', progress_unit: 'episode' };
  assert.equal(activityText.activityEventText({ kind: 'created', change: null }, series), '기록을 추가했어요');
  assert.equal(activityText.activityEventText({ kind: 'progress_changed', change: { before: 4, after: 5 } }, series), '에피소드 5까지 봤어요');
  assert.equal(activityText.activityEventText({ kind: 'notes_changed', change: { before: true, after: false } }, series), '노트를 삭제했어요');
  assert.equal(activityText.activityEventText({ kind: 'score_changed', change: { before: 7, after: 9 } }, series), '별점을 7점에서 9점으로 변경했어요');
});

test('활동 문구의 조사는 바뀐 값의 마지막 소리를 따른다', () => {
  const text = (kind, after, item = { media_type: 'movie' }) => activityText.activityEventText({ kind, change: { before: null, after } }, item);
  assert.deepEqual(
    [text('total_changed', 10), text('total_changed', 12), text('repeats_changed', 3), text('started_on_changed', '2025-03-10'), text('finished_on_changed', '2025-03-01')],
    ['전체 진행량을 10으로 변경했어요', '전체 진행량을 12로 변경했어요', '이전 반복 횟수를 3으로 변경했어요', '시작 날짜를 2025-03-10으로 변경했어요', '종료 날짜를 2025-03-01로 변경했어요']
  );
  assert.deepEqual(
    [text('progress_changed', 3), text('progress_changed', 3, { media_type: 'movie', progress_unit: 'hour' })],
    ['진행량을 3회로 변경했어요', '진행량을 3시간으로 변경했어요']
  );
});

test('타임라인은 끝낸 시즌 번호에 맞는 조사를 붙인다', () => {
  const finished = (number) => ({
    id: `completed-${number}`, activity_key: `completed:${number}`, kind: 'completed', item_id: 7, change: null, episode: null,
    record: { ...seasonRecord, id: 40 + number, season_number: number, season: { title: `시즌 ${number}`, poster_url: null } },
    occurred_on: '2026-10-05', occurred_at: `2026-10-05T1${number}:00:00Z`,
  });
  const view = renderTimeline({ items: [harbor], records: [finished(3), finished(2)], months: [{ month: '2026-10', activity_count: 2, work_count: 1, episode_count: 0 }] });
  assert.deepEqual(view.buttons.map((button) => button.props['aria-label']), ['밤의 항구, 시즌 3을 완료했어요, 상세 보기', '밤의 항구, 시즌 2를 완료했어요, 상세 보기']);
});

test('한 해 히트맵은 주 시작 요일에 따라 53주나 54주를 모두 담는다', () => {
  const heatmap = loadSource('src/features/timeline/ActivityHeatmap.tsx', {}, {
    react: require('react'),
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: 'Fragment' },
    '@tanstack/react-query': { useQuery: () => ({}) },
  });

  assert.equal(heatmap.weeksCovering('2026-01-01', '2026-12-31', 'sunday'), 53);
  // 2028 starts on a Saturday and is a leap year: January 1 has a week of its own, December 31 another.
  assert.equal(heatmap.weeksCovering('2028-01-01', '2028-12-31', 'sunday'), 54);
  assert.equal(heatmap.weeksCovering('2028-01-01', '2028-12-31', 'monday'), 53);
});
