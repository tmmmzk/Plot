const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadSource } = require('./load-source.cjs');
const { queryKeys } = loadSource('src/lib/queryKeys.ts');
const result = (id, provider = 'yes24') => ({ source: { provider, id, url: '' }, images: { poster: { url: '' }, backdrop: { url: '' } },
  media_type: 'book', classification: { automatic: 'manga', basis: 'goodsType' }, title: '책 ' + id, original_title: null, release_year: null,
  preview: { edition: null, volume: null, game_type: null, version_title: null, platforms: [], creators: [] } });

function render(state, props = {}) {
  let options;
  const buttons = [], navigations = [];
  const ActionButton = (value) => { buttons.push(value); return React.createElement('button', {
    disabled: value.disabled, 'aria-label': value['aria-label'], 'aria-current': value['aria-current'],
  }, value.children); };
  const OverflowText = ({ as = 'span', children, className, lines, tooltip }) => React.createElement(
    as,
    { className, 'data-lines': lines, 'data-tooltip': tooltip },
    children,
  );
  const runtime = { react: React, 'react/jsx-runtime': require('react/jsx-runtime') };
  const mediaDefinitions = loadSource('src/lib/mediaDefinitions.ts');
  const searchSummary = loadSource('src/features/library/searchResultSummary.ts', {}, {
    '../../lib/mediaByline': loadSource('src/lib/mediaByline.ts'),
    '../../lib/mediaDefinitions': mediaDefinitions,
  });
  const searchResultCard = loadSource('src/components/search/SearchResultCard.tsx', {}, {
    ...runtime,
    '../../lib/mediaDefinitions': mediaDefinitions,
    '../ui': { OverflowText },
  });
  const pagination = loadSource('src/components/ui/Pagination.tsx', {}, { ...runtime, './ActionButton': { ActionButton } });
  const searchLayout = loadSource('src/components/search/SearchLayout.tsx', {}, {
    ...runtime, '../ui/ActionButton': { ActionButton },
  });
  const { SearchScreen } = loadSource('src/features/library/SearchScreen.tsx', {}, {
    ...runtime,
    '../../components/ui/Pagination': pagination,
    '../../components/search/SearchResultCard': searchResultCard,
    '../../components/search/SearchLayout': searchLayout,
    '@tanstack/react-query': { useQuery: (value) => { options = value; return state; } },
    '../../api/catalog': { searchMedia: async (...args) => ({ results: [], problems: [], args }) },
    '../../components/ui': {
      ActionButton,
      SearchResultsSkeleton: () => React.createElement('div', null, '로딩'),
      Notice: ({ children }) => React.createElement('div', null, children),
      PageScreen: ({ as = 'section', utility: _utility, ...props }) => React.createElement(as, props),
      PageHeading: ({ title, subtitle }) => React.createElement('header', null,
        React.createElement('h1', null, title), React.createElement('p', null, subtitle)),
    },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/dialog/DialogPresence': { DialogPresence: ({ children }) => children || null },
    '../../lib/mediaDefinitions': mediaDefinitions,
    '../../lib/librarySelectors': loadSource('src/lib/librarySelectors.ts', {}, {
      './format': loadSource('src/lib/format.ts'), './mediaDefinitions': mediaDefinitions,
    }),
    './searchResultSummary': searchSummary,
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000 },
    '../../lib/queryKeys': { queryKeys },
  });
  const html = renderToStaticMarkup(React.createElement(SearchScreen, {
    query: '책', mediaType: 'manga', library: [], preferences: { search_sources: {} },
    onPageChange: (page) => navigations.push(page), ...props,
  }));
  return { html, options, buttons, navigations };
}
const data = (page, total_pages, has_next, results = []) => ({
  data: { results, problems: [], pagination: { page, total_pages, has_next } },
});

test('search replaces and deduplicates pages using only the numeric page', async () => {
  const view = render(data(2, 5, true, [result('2'), result('2')]), { page: 2 });
  assert.equal((view.html.match(/상세 보기/g) || []).length, 1);
  assert.match(view.html, /<p>만화 검색<\/p>/);
  assert.doesNotMatch(view.html, /개 결과|2페이지 ·/);
  view.buttons.find((b) => b.children === 5).onClick();
  assert.deepEqual(view.navigations, [5]);
  assert.equal((await view.options.queryFn({ signal: undefined })).args[3], 2);
  assert.doesNotMatch(view.html, /출처별|필터 적용 전/);
});

test('unknown mixed totals never grow a list of page buttons', () => {
  for (const page of [1, 2, 3, 8, 20]) {
    const view = render(data(page, null, true), { page });
    assert.equal(view.buttons.filter((b) => typeof b.children === 'number').length, 0);
    assert.match(view.html, new RegExp('aria-label="' + page + '페이지"'));
    view.buttons.find((b) => b.children === '다음').onClick();
    assert.deepEqual(view.navigations, [page + 1]);
  }
});

test('direct URL page has previous navigation without session storage', () => {
  const view = render(data(20, null, true), { page: 20 });
  view.buttons.find((b) => b.children === '이전').onClick();
  assert.deepEqual(view.navigations, [19]);
});

test('large known totals use bounded numbers and last page disables next', () => {
  const view = render(data(500, 500, false), { page: 500 });
  assert.equal(view.buttons.filter((b) => typeof b.children === 'number').length, 6);
  assert.match(view.html, /…/);
  assert.equal(view.buttons.find((b) => b.children === '다음').disabled, true);
  view.buttons.find((b) => b.children === '다음').onClick();
  assert.deepEqual(view.navigations, []);
});

test('all provider failure shows retry, not empty-results or next-page advice', () => {
  let retries = 0;
  const state = data(1, null, false);
  state.data.problems = [{ provider_name: 'AniList', message: 'temporary' }];
  state.refetch = () => { retries++; };
  const view = render(state);
  assert.doesNotMatch(view.html, /검색 결과가 없습니다|일치하는 결과|다음 페이지를 확인/);
  assert.equal(view.buttons.find((b) => b.children === '다음'), undefined);
  view.buttons.find((b) => b.children === '다시 시도').onClick();
  assert.equal(retries, 1);
  assert.deepEqual(view.navigations, []);
});

test('partial failure retains successful items and real continuation', () => {
  const state = data(2, null, true, [result('1')]);
  state.data.problems = [{ provider_name: 'AniList', message: 'temporary' }];
  const view = render(state, { page: 2 });
  assert.match(view.html, /책 1/);
  assert.equal(view.buttons.find((b) => b.children === '다음').disabled, false);
  assert.ok(view.buttons.find((b) => b.children === '다시 시도'));
});

test('filtered empty page differs from failures and genuine no results', () => {
  assert.match(render(data(2, 5, true), { page: 2 }).html, /다음 페이지를 확인/);
  assert.match(render(data(1, 0, false)).html, /검색 결과가 없습니다/);
  assert.doesNotMatch(render(data(10, 3, false), { page: 10 }).html, /마지막 페이지입니다/);
});

test('fetching prevents all navigation including repeated handler calls', () => {
  const view = render({ ...data(2, 5, true), isFetching: true }, { page: 2 });
  for (const button of view.buttons) {
    assert.equal(button.disabled, true);
    button.onClick();
  }
  assert.deepEqual(view.navigations, []);
});

test('request error retains retry and previous-page escape', () => {
  let retries = 0;
  const view = render({ error: new Error('실패'), refetch: () => { retries++; } }, { page: 3 });
  assert.doesNotMatch(view.html, /상세 보기|이 페이지에는 결과/);
  view.buttons.find((b) => b.children === '다시 시도').onClick();
  view.buttons.find((b) => b.children === '이전').onClick();
  assert.equal(retries, 1);
  assert.deepEqual(view.navigations, [2]);
});

test('single-provider search hides the provider and ebook flag from the summary', () => {
  const item = { ...result('1'), release_year: 2026,
    preview: { ...result('1').preview, creators: ['Tatsuki Fujimoto'], edition: '기타' } };
  const { html } = render(data(1, 1, false, [item]));
  const summaries = [...html.matchAll(/<span[^>]* data-lines="2" data-tooltip="([^"]*)">([^<]*)<\/span>/g)];
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0][1], 'Tatsuki Fujimoto · 2026 · YES24');
  assert.match(html, /aria-label="책 1 상세 보기 · Tatsuki Fujimoto · 2026 · YES24"/);
  assert.equal(summaries[0][2], 'Tatsuki Fujimoto · 2026');
  assert.doesNotMatch(html, /전자책|기타|<span>양장본/);
});

test('mixed-provider search always includes each provider in the summary', () => {
  const items = [
    { ...result('1'), preview: { ...result('1').preview, creators: ['저자'] } },
    result('2', 'kakao-books'),
  ];
  const { html } = render(data(1, 1, false, items));
  const summaries = [...html.matchAll(/<span[^>]* data-lines="2" data-tooltip="([^"]*)">([^<]*)<\/span>/g)];
  assert.deepEqual(summaries.map((match) => match[2]), ['저자 · YES24', 'Kakao Books']);
  assert.deepEqual(summaries.map((match) => match[1]), ['저자 · YES24', 'Kakao Books']);
});

test('missing summary information keeps the card layout without adding filler', () => {
  const { html } = render(data(1, 1, false, [result('1')]));
  assert.match(html, /<span[^>]* data-lines="2" data-tooltip="YES24"><\/span>/);
  assert.match(html, /aria-label="책 1 상세 보기 · YES24"/);
  assert.doesNotMatch(html, /정보 없음|미상|undefined/);
});
