const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadSource } = require('./load-source.cjs');

const result = (id) => ({ provider_key: 'yes24', provider_name: 'YES24', provider_id: id,
  media_type: 'book', library_category: 'manga', title: `책 ${id}`, metadata: {} });

function render(state, props = {}, history = {}) {
  let options;
  const buttons = [];
  const navigations = [];
  const { SearchScreen } = loadSource('src/features/library/SearchScreen.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': { useQuery: (value) => { options = value; return state; } },
    './searchPageHistory': { readSearchPages: () => history, saveSearchPages: () => {} },
    '../../api': { searchMedia: async (...args) => ({ results: [], problems: [], args }) },
    '../../components/ui': {
      ActionButton: (value) => { buttons.push(value); return React.createElement('button', { disabled: value.disabled }, value.children); },
      SearchResultsSkeleton: () => React.createElement('div', null, '로딩'),
      Notice: ({ children }) => React.createElement('div', null, children),
      PageHeading: ({ title, subtitle }) => React.createElement('h1', null, title, subtitle),
    },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../lib/media': { getMediaTypeLabel: () => '만화', mediaFormatLabels: {} },
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000 },
  });
  const html = renderToStaticMarkup(React.createElement(SearchScreen, {
    query: '책', mediaType: 'manga', library: [], preferences: { search_sources: {} },
    onPageChange: (...args) => navigations.push(args), ...props,
  }));
  return { html, options, buttons, navigations };
}

test('search replaces pages and deduplicates IDs inside the current page', async () => {
  const first = render({ data: { results: [result('1')], problems: [], next_cursor: 'second' } });
  first.buttons.find((b) => b.children === '다음').onClick();
  assert.deepEqual(first.navigations, [[2, 'second']]);
  assert.equal(first.buttons.find((b) => b.children === '이전').disabled, true);
  const second = render({ data: { results: [result('2'), result('2')], problems: [], next_cursor: 'third' } }, { page: 2, cursor: 'second' });
  assert.match(second.html, /aria-label="2페이지"/);
  assert.doesNotMatch(second.html, /검색 ·|2페이지 · 1개/);
  assert.doesNotMatch(second.html, /책 1/);
  assert.equal((second.html.match(/class="searchCard"/g) || []).length, 1);
  second.buttons.find((b) => b.children === '이전').onClick();
  assert.deepEqual(second.navigations, [[1, undefined]]);
  assert.equal(second.buttons.some((b) => b.children === '처음'), false);
  const response = await second.options.queryFn({ signal: undefined });
  assert.equal(response.args[3], 'second');
  assert.notDeepEqual(first.options.queryKey, second.options.queryKey);
});

test('empty filtered page allows next; in-flight next clicks are ignored', () => {
  const view = render({ data: { results: [], problems: [], next_cursor: 'next' }, isFetching: true });
  assert.match(view.html, /다음 페이지를 확인/);
  const next = view.buttons.find((b) => b.children === '다음');
  assert.equal(next.disabled, true);
  next.onClick();
  assert.equal(view.navigations.length, 0);
});

test('failure offers retry and previous without rendering the previous page as current', () => {
  let retries = 0;
  const view = render({ error: new Error('실패'), refetch: () => { retries++; } }, { page: 3, cursor: 'third' }, { 2: 'second' });
  assert.match(view.html, /실패/);
  assert.doesNotMatch(view.html, /class="searchCard"/);
  view.buttons.find((b) => b.children === '다시 시도').onClick();
  view.buttons.find((b) => b.children === '이전').onClick();
  assert.equal(retries, 1);
  assert.deepEqual(view.navigations, [[2, 'second']]);
});

test('last page disables next and direct deep links can return to first', () => {
  const view = render({ data: { results: [], problems: [], next_cursor: null } }, { page: 5, cursor: 'fifth' });
  assert.equal(view.buttons.find((b) => b.children === '다음').disabled, true);
  assert.equal(view.buttons.find((b) => b.children === '이전').disabled, true);
  view.buttons.find((b) => b.children === '처음').onClick();
  assert.deepEqual(view.navigations, [[1]]);
});

test('visited cursors survive reload and tolerate denied or corrupt storage', () => {
  const values = new Map();
  const sessionStorage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  const first = loadSource('src/features/library/searchPageHistory.ts', { sessionStorage });
  first.saveSearchPages('scope', { 2: 'second' });
  const reloaded = loadSource('src/features/library/searchPageHistory.ts', { sessionStorage });
  assert.equal(reloaded.readSearchPages('scope')[2], 'second');
  assert.equal(Object.keys(reloaded.readSearchPages('other')).length, 0);
  values.set('search-pages:scope', 'broken json');
  assert.equal(Object.keys(reloaded.readSearchPages('scope')).length, 0);
  const denied = loadSource('src/features/library/searchPageHistory.ts', { sessionStorage: {
    getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); },
  } });
  assert.doesNotThrow(() => denied.saveSearchPages('scope', {}));
  assert.equal(Object.keys(denied.readSearchPages('scope')).length, 0);
});

test('known provider totals appear by controls, not in the heading', () => {
  const view = render({ data: { results: [result('1')], problems: [], pagination: [
    { provider_key: 'yes24', provider_name: 'YES24', page: 1, total_pages: 3, total_results: 44 },
  ] } });
  assert.match(view.html, /1 \/ 3/);
  assert.doesNotMatch(view.html, /원본 검색|필터 적용 전|searchPageSource/);
  assert.doesNotMatch(view.html, /검색 ·/);
});

test('unknown totals stay unknown and multiple sources are not summed', () => {
  const unknown = render({ data: { results: [], problems: [], pagination: [
    { provider_key: 'igdb', provider_name: 'IGDB', page: 1, total_pages: null, total_results: null },
  ] } });
  assert.doesNotMatch(unknown.html, /1 \/|원본 검색/);
  const mixed = render({ data: { results: [], problems: [], pagination: [
    { provider_key: 'yes24', provider_name: 'YES24', media_type: 'book', page: 1, total_pages: 3, total_results: 44 },
    { provider_key: 'kakao-books', provider_name: 'Kakao', media_type: 'book', page: 1, total_pages: 50, total_results: 1000 },
  ] } });
  assert.doesNotMatch(mixed.html, /<details|출처별 페이지 정보|1 \/ /);
  assert.doesNotMatch(mixed.html, /1,044/);
});
