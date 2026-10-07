const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { loadSource } = require('./load-source.cjs');

const chrome = loadSource('src/components/layout/AppChrome.tsx', {}, {
  react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
  '@tanstack/react-query': require('@tanstack/react-query'),
  '../../api/auth': { logout() {} },
  '../../lib/authSession': { completeAuthTransition() {} },
  '../../lib/mediaDefinitions': loadSource('src/lib/mediaDefinitions.ts'),
  '../ui': { LoadingSpinner: 'span', OverflowText: 'span' },
  '../ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
});

test('데스크톱과 모바일 메뉴는 같은 항목을 같은 순서로 쓴다', () => {
  assert.deepEqual(Array.from(chrome.primaryNavigation, (item) => item.label), ['홈', '둘러보기']);
  assert.deepEqual(Array.from(chrome.utilityNavigation, (item) => item.label), ['리스트', '캘린더', '타임라인', '통계', '설정']);
  assert.deepEqual(Array.from(chrome.utilityNavigation, (item) => item.target.kind), ['lists', 'calendar', 'timeline', 'stats', 'settings']);
});

test('작품 상세에서는 그 작품 종류의 분류가 현재 메뉴로 표시된다', () => {
  const { isNavigationActive } = chrome;
  const books = { kind: 'category', mediaType: 'book' };
  assert.equal(isNavigationActive(books, { kind: 'category', mediaType: 'book' }), true);
  assert.equal(isNavigationActive(books, { kind: 'detail', mediaType: 'book', slug: 'night-harbor' }), true);
  assert.equal(isNavigationActive(books, { kind: 'detail', mediaType: 'movie', slug: 'dawn-stop' }), false);
  assert.equal(isNavigationActive({ kind: 'tv-series' }, { kind: 'tv-series' }), true);
  assert.equal(isNavigationActive({ kind: 'settings', tab: 'account' }, { kind: 'settings', tab: 'notifications' }), true);
  assert.equal(isNavigationActive({ kind: 'home' }, { kind: 'stats' }), false);
});
