const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');
const fixture = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_credits.fixture.json'), 'utf8'));
const contract = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_contract.openapi.json'), 'utf8'));
const presentation = loadSource('src/features/detail/characterPresentation.ts');
const { creditCards, characterCreditPresentation, performanceRoleLines, tmdbDepartmentLabel } = presentation;
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const { mergeCatalog } = loadSource('src/features/detail/detailMetadata.ts', {}, {
  '../../lib/mediaByline': loadSource('src/lib/mediaByline.ts'),
  '../../lib/format': loadSource('src/lib/format.ts'), '../../lib/mediaDefinitions': definitions
});
const catalog = loadSource('src/api/catalog.ts', { URLSearchParams }, { './client': { apiFetch() {} } });
const entity = (id) => ({ ref: { provider: 'tmdb', entity_type: 'person', provider_id: id }, name: 'Same name', native_name: null, image_url: null, external_url: null });
const performance = (id, role) => ({ performer: entity(id), character_ref: null, character_name: role, performance_type: 'unknown', language: null, source_credit_id: role, episode_count: 8 });
const cast = (items) => ({ character_participations: { items: [], availability: 'unavailable', coverage: 'unknown', language_filter: null }, performances: { items, availability: 'available', coverage: 'complete', language_filter: null } });

test('API fixture의 캐릭터와 성우 참조를 연결하고, 성우 표시 설정은 보조 정보에만 적용한다', () => {
  const cards = creditCards(fixture.catalog.credits);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].performances.length, 2);
  assert.equal(cards[1].performances.length, 0);
  assert.equal(characterCreditPresentation(cards[0]).tertiary, '성우: Actor One 외 1명');
  assert.equal(characterCreditPresentation(cards[0], false).tertiary, '');
  assert.equal(cards[0].performances[0].language, 'ja');
  assert.equal(contract.info.version, 'credits-1,titles-2,publication-2,tracking-1,contributors-1,screen-3,game-3,relations-1,overview-2,items-1,structure-1,classification-1,summary-1,watches-1,library-1');
});

test('같은 사람의 모든 배역을 묶고 동명이인은 합치지 않는다', () => {
  const cards = creditCards(cast([performance('1', 'First'), performance('1', 'Second'), performance('2', 'Third')]));
  assert.equal(cards.length, 2);
  assert.equal(cards[0].performances.length, 2);
  assert.equal(characterCreditPresentation(cards[0]).secondary, 'First, Second');
  assert.equal(characterCreditPresentation(cards[0], false).primary, 'Same name');
  assert.equal(characterCreditPresentation(cards[1], false).tertiary, '8화 출연');
  assert.equal(tmdbDepartmentLabel('Acting'), '연기');
});

test('식별자 없는 개체를 이름으로 연결하거나 병합하지 않는다', () => {
  const credits = structuredClone(fixture.catalog.credits);
  credits.character_participations.items[0].character.ref = null;
  credits.performances.items.forEach((credit) => { credit.character_ref = null; credit.performer.ref = null; });
  const cards = creditCards(credits);
  assert.equal(cards.length, 4);
  assert.equal(cards[0].performances.length, 0);
});

test('정상 빈 목록은 비우며, 조회하지 않은 응답과 실패만 이전 목록을 유지한다', () => {
  const base = fixture.catalog;
  const cleared = { credits: cast([]) };
  assert.equal(mergeCatalog(base, cleared).credits.performances.items.length, 0);
  const unrequested = structuredClone(cleared);
  unrequested.credits.character_participations.availability = 'not_requested';
  unrequested.credits.performances.availability = 'not_requested';
  assert.deepEqual(JSON.parse(JSON.stringify(mergeCatalog(base, unrequested).credits)), fixture.catalog.credits);
  assert.deepEqual(mergeCatalog(base), fixture.catalog);
});

function component(detail) {
  return loadSource('src/features/detail/CharacterSection.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@fortawesome/free-solid-svg-icons': { faArrowUpRightFromSquare: {} },
    '@tanstack/react-query': { useQuery: () => ({ data: detail, isLoading: false, error: null }) },
    '../../api/catalog': { getCharacterDetail() {}, supportsCreditDetail: catalog.supportsCreditDetail },
    '../../components/dialog/DialogFrame': { DialogFrame: (props) => React.createElement('section', { role: 'dialog', 'aria-label': props.title }, props.children) },
    '../../components/dialog/DialogPresence': { DialogPresence: (props) => props.children },
    '../../components/ui': { ActionButton: 'button', Notice: 'p', OverflowText: (props) => React.createElement(props.as ?? 'span', {}, props.children) },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/scroll/DragScrollRail': { DragScrollRail: (props) => React.createElement('div', {}, props.heading, props.actions, props.children) },
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000, STABLE_MEDIA_CACHE_TTL_MS: 1000 },
    '../../lib/queryKeys': { queryKeys: { characters: { detail: (...parts) => parts } } },
    './characterPresentation': presentation
  }).CharacterSection;
}
const renderedText = (renderer) => JSON.stringify(renderer.toJSON());

test('실제 캐릭터 화면은 다중 성우의 원어 이름과 링크를 보존한다', async () => {
  const detail = { entity_type: 'character', name: 'Hero', native_name: '勇者', alternative_names: [], description: null, gender: null, birth_date: null, age: null, height: null, blood_type: null, image_url: null, external_url: null, appearances: [] };
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(detail), { credits: fixture.catalog.credits, mediaProviderId: '1', mediaType: 'anime', onOpenRelated() {}, preferences: { show_voice_actor_info: true } })); });
  await act(async () => renderer.root.findAllByType('button')[0].props.onClick());
  assert.match(renderedText(renderer), /Actor One/);
  assert.match(renderedText(renderer), /Actor Two/);
  assert.match(renderedText(renderer), /声優一/);
  assert.equal(renderer.root.findAllByType('a')[0].props.href, 'https://anilist.co/staff/20');
  await act(async () => renderer.unmount());
});

test('실제 인물 화면은 인물 정보를 한 번만 쓰고 현재 작품의 모든 배역을 정보 행에 합친다', async () => {
  const detail = { entity_type: 'person', name: 'Same name', image_url: null, description: 'Bio', occupations: ['Acting'], gender: 'Male', age: null, birth_date: null, death_date: null, home_town: null, external_url: null, appearances: [] };
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(detail), { credits: cast([performance('1', 'First'), performance('1', 'Second')]), mediaProviderId: '1', mediaType: 'tv', onOpenRelated() {}, preferences: { show_voice_actor_info: false } })); });
  await act(async () => renderer.root.findAllByType('button')[0].props.onClick());
  const textOf = (node) => typeof node === 'string' ? node : node.children.map(textOf).join('|');
  const dialog = textOf(renderer.root.findByType('dl'));
  assert.match(dialog, /^배역\|First \(8화\)\|Second \(8화\)\|분야/);
  assert.match(renderedText(renderer), /남성/);
  assert.doesNotMatch(renderedText(renderer), /성우/);
  await act(async () => renderer.unmount());
});

test('배역 행은 0화와 빈 값을 숨기고, 구분이 필요할 때만 배역 미상을 쓴다', () => {
  const role = (name, episodes) => ({ ...performance('1', name), episode_count: episodes });
  assert.deepEqual(performanceRoleLines([role('Lead', null)]), ['Lead']);
  assert.deepEqual(performanceRoleLines([role('Lead', 0)]), ['Lead']);
  assert.deepEqual(performanceRoleLines([role('', null)]), []);
  assert.deepEqual(performanceRoleLines([role('', 3)]), ['배역 미상 (3화)']);
  assert.deepEqual(performanceRoleLines([role('Lead', 5), role('', 2)]), ['Lead (5화)', '배역 미상 (2화)']);
});

test('AniList 성우 참조는 인물 ID를 캐릭터 조회에 보내지 않고 외부 링크로 연다', async () => {
  const credits = structuredClone(fixture.catalog.credits);
  credits.character_participations.items = [];
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(null), { credits, mediaProviderId: '1', mediaType: 'anime', onOpenRelated() {}, preferences: { show_voice_actor_info: true } })); });
  assert.equal(renderer.root.findAllByType('button').length, 0);
  assert.equal(renderer.root.findAllByType('a')[0].props.href, 'https://anilist.co/staff/20');
  await assert.rejects(catalog.getCharacterDetail(credits.performances.items[0].performer), /지원하지 않는/);
  await act(async () => renderer.unmount());
});

test('캐릭터와 연결되지 않은 성우도 성우 표시 설정을 따른다', async () => {
  const credits = structuredClone(fixture.catalog.credits);
  credits.performances.items.forEach((credit) => { credit.character_ref = null; });
  credits.performances.items.push(performance('3', 'Live role'));
  assert.equal(creditCards(credits).filter((card) => card.kind === 'person').length, 3);
  assert.deepEqual(creditCards(credits, false).filter((card) => card.kind === 'person').map((card) => card.performances[0].character_name), ['Live role']);
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(null), { credits, mediaProviderId: '1', mediaType: 'anime', onOpenRelated() {}, preferences: { show_voice_actor_info: false } })); });
  assert.doesNotMatch(renderedText(renderer), /Actor One|Actor Two/);
  assert.match(renderedText(renderer), /Live role/);
  await act(async () => renderer.unmount());
});
