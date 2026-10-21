const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

test('공유 목록은 원래 도서 유형을 유지한 응답의 최종 만화 분류를 표시한다', () => {
  const item = { title: 'Book', media_type: 'book', release_year: 2026, images: { poster: { url: '' } },
    classification: { automatic: 'book', override: 'manga', effective: 'manga' } };
  const passthrough = ({ children }) => React.createElement(React.Fragment, null, children);
  const posterLayout = loadSource('src/components/poster/PosterLayout.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../ui': { OverflowText: passthrough },
    './PosterCards': { PosterCardTitle: () => null },
  });
  const { default: SharedListScreen } = loadSource('src/features/lists/SharedListScreen.tsx', {
    document: { title: '', createElement: () => ({ remove() {} }), head: { append() {} } }
  }, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': { useQuery: () => ({ data: { title: 'List', shared_by: 'Owner', items: [item] } }) },
    '../../api/client': { apiFetch() {} },
    '../../components/ui': { ActionButton: passthrough, LoadingSpinner: passthrough, Notice: passthrough, OverflowText: passthrough, PageHeading: () => null, PageScreen: ({ as = 'section', utility: _utility, ...props }) => React.createElement(as, props) },
    '../../components/poster/PosterLayout': posterLayout,
    '../../lib/mediaDefinitions': loadSource('src/lib/mediaDefinitions.ts'),
    '../../lib/queryKeys': loadSource('src/lib/queryKeys.ts')
  });
  let renderer;
  act(() => { renderer = create(React.createElement(SharedListScreen, { token: 'test-share' })); });
  assert.equal(renderer.root.findAll((node) => node.type === 'span' && node.children.join('') === '만화').length, 1);
  assert.equal(renderer.root.findByType(posterLayout.PosterSummary).props.children, '만화 · 2026');
  act(() => { renderer.unmount(); });
});
