const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const formatting = loadSource('src/lib/format.ts');
const { getPosterSummaryText, getShortProgress, getTrackingNumbers } = loadSource('src/lib/librarySelectors.ts', {}, {
  './format': formatting,
  './mediaDefinitions': definitions,
});

// A library row: the record's progress and scope, and the work's type.
const item = ({ media_type = 'anime', progress_unit = 'episode', progress = 3, total = 12, playthrough = 1, summary = null, ...overrides } = {}) => ({
  status: 'in_progress',
  score: null,
  scope: { kind: summary ? 'season_summary' : 'work', playthrough, season_number: null, parent_id: null, season: null, summary },
  progress: { value: progress, total, unit: progress_unit },
  item: { media_type },
  ...overrides,
});

test('status-grouped summaries omit a repeated status but keep useful metadata', () => {
  assert.equal(getPosterSummaryText(item({ status: 'planned', progress: 0 }), undefined, { includeStatus: false }), '');
  assert.equal(getPosterSummaryText(item({ status: 'paused', score: 8 }), 2, { includeStatus: false }), '2회차 · 에피소드 3 / 12 · 8점');
  assert.equal(getPosterSummaryText(item({ media_type: 'game', progress_unit: 'hour', status: 'completed', progress: 15.5, total: null }), undefined, { includeStatus: false }), '15.5시간');
});

test('ungrouped summaries retain the tracking status', () => {
  assert.equal(getShortProgress(item({ status: 'planned', progress: 0 })), '계획됨');
  assert.equal(getShortProgress(item({ status: 'paused' })), '중단 · 에피소드 3 / 12');
});

test('TV 부모 요약은 전체 작품 번호 대신 대표 시즌과 그 시즌의 회차를 표시한다', () => {
  const parent = item({ id: 1, media_type: 'tv', playthrough: 3,
    summary: { entry_id: 2, season_number: 0, playthrough: 2 } });
  const trackingNumber = getTrackingNumbers([parent]).get(parent.id);
  assert.equal(trackingNumber, 2);
  assert.equal(getPosterSummaryText(parent, trackingNumber), '시즌 0 · 2회차 · 에피소드 3 / 12');
});
