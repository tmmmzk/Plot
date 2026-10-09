const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

const sections = loadSource('src/features/home/homeSections.ts');
const plain = (value) => JSON.parse(JSON.stringify(value));

const weekend = { key: 'list', list_id: 3, limit: 6 };
const favorites = { key: 'list', list_id: 8, limit: 10 };
const inProgress = { key: 'in_progress', limit: 12 };

test('리스트 섹션은 모두 key가 list라서 리스트 ID로 서로 구분한다', () => {
  assert.equal(sections.homeSectionId(inProgress), 'in_progress');
  assert.equal(sections.homeSectionId(weekend), 'list:3');
  assert.notEqual(sections.homeSectionId(weekend), sections.homeSectionId(favorites));
});

test('리스트 섹션끼리 순서만 바꾸거나 하나만 고쳐도 변경으로 본다', () => {
  const saved = [inProgress, weekend, favorites];
  assert.equal(sections.sameHomeSections(saved, [inProgress, { ...weekend }, { ...favorites }]), true);
  assert.equal(sections.sameHomeSections(saved, [inProgress, favorites, weekend]), false, '순서 바꾸기');
  assert.equal(sections.sameHomeSections(saved, [inProgress, favorites]), false, '하나만 지우기');
  assert.equal(sections.sameHomeSections(saved, [inProgress, weekend, { ...favorites, limit: 4 }]), false, '하나만 개수 바꾸기');
  assert.equal(sections.sameHomeSections(saved, [inProgress, weekend, { ...favorites, list_id: 9 }]), false, '다른 리스트로 바꾸기');
});

test('추가 메뉴의 선택지는 저장할 섹션 모양이 된다', () => {
  assert.deepEqual(plain(sections.newHomeSection(sections.listSectionId(8))), { key: 'list', list_id: 8, limit: 12 });
  assert.deepEqual(plain(sections.newHomeSection('highly_rated')), { key: 'highly_rated', limit: 12 });
  assert.equal(sections.isListSection(sections.newHomeSection('list:8')), true);
  assert.equal(sections.isListSection(inProgress), false);
});

test('섹션이 서버 상한인 12개가 되면 더 추가할 수 없다', () => {
  const lists = Array.from({ length: 11 }, (_, index) => ({ key: 'list', list_id: index + 1, limit: 12 }));
  assert.equal(sections.MAX_HOME_SECTIONS, 12);
  assert.equal(sections.canAddHomeSection([inProgress, ...lists.slice(0, 10)]), true);
  assert.equal(sections.canAddHomeSection([inProgress, ...lists]), false);
});
