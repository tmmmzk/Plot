const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadSource } = require('./load-source.cjs');

const result = (id) => ({ provider_key: 'yes24', provider_name: 'YES24', provider_id: id,
  media_type: 'book', library_category: 'manga', title: `책 ${id}`, metadata: {} });

function render(state, props = {}) {
  let options;
  const buttons = [];
  const { SearchScreen } = loadSource('src/features/library/SearchScreen.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': { useInfiniteQuery: (value) => { options = value; return state; } },
    '../../components/ui': {
      ActionButton: (value) => { buttons.push(value); return React.createElement('button', { disabled: value.disabled }, value.children); },
      Notice: ({ children }) => React.createElement('p', null, children),
      PageHeading: ({ title, subtitle }) => React.createElement('h1', null, title, subtitle),
    },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../lib/media': { getMediaTypeLabel: () => '만화', mediaFormatLabels: {} },
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000 },
  });
  const html = renderToStaticMarkup(React.createElement(SearchScreen, {
    query: '책', mediaType: 'manga', library: [], preferences: { search_sources: {} }, ...props,
  }));
  return { html, options, buttons };
}

test('search appends pages, deduplicates native IDs and offers continuation', () => {
  let calls = 0;
  const { html, options, buttons } = render({ data: { pages: [
    { results: [result('1')], problems: [], next_cursor: 'next' },
    { results: [result('1'), result('2')], problems: [], next_cursor: 'last' },
  ] }, hasNextPage: true, fetchNextPage: () => { calls += 1; } });
  assert.match(html, /2개 표시 중/);
  assert.equal((html.match(/class="searchCard"/g) || []).length, 2);
  buttons.find((button) => button.children === '더 보기').onClick();
  assert.equal(calls, 1);
  assert.equal(options.getNextPageParam({ next_cursor: null }), undefined);
  assert.equal(options.getNextPageParam({ next_cursor: 'next' }), 'next');
});

test('empty filtered page can continue and loading disables duplicate clicks', () => {
  const { html, buttons } = render({ data: { pages: [{ results: [], problems: [] }] },
    hasNextPage: true, isFetching: true, isFetchingNextPage: true });
  assert.match(html, /계속 검색할 수 있습니다/);
  assert.equal(buttons.find((button) => button.children === '불러오는 중…').disabled, true);
});

test('later page failure keeps earlier results and search changes use another cache key', () => {
  const state = { data: { pages: [{ results: [result('1')], problems: [] }] },
    error: new Error('다음 페이지 실패'), hasNextPage: true };
  const first = render(state);
  assert.match(first.html, /1개 표시 중/);
  assert.match(first.html, /다음 페이지 실패/);
  assert.notDeepEqual(first.options.queryKey, render(state, { query: '다른 책' }).options.queryKey);
  assert.notDeepEqual(first.options.queryKey, render(state, { mediaType: 'book' }).options.queryKey);
});
