const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');
const fixture = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_credits.fixture.json'), 'utf8'));
const contract = JSON.parse(fs.readFileSync(require.resolve('../../backend/apps/media/catalog_contract.openapi.json'), 'utf8'));
const presentation = loadSource('src/features/detail/characterPresentation.ts');
const { creditCards, creditCountLabel, characterCreditPresentation, performanceRoleLines, tmdbDepartmentLabel } = presentation;
const definitions = loadSource('src/lib/mediaDefinitions.ts');
const catalog = loadSource('src/api/catalog.ts', { URLSearchParams }, { './client': { apiFetch() {} } });
const entity = (id) => ({ ref: { provider: 'tmdb', entity_type: 'person', provider_id: id }, name: 'Same name', native_name: null, image_url: null, external_url: null });
const performance = (id, role) => ({ performer: entity(id), character_ref: null, character_name: role, performance_type: 'unknown', language: null, source_credit_id: role, episode_count: 8 });
// A performer as the server groups them: the person and every role they play in the work.
const person = (id, roles) => ({ performer: entity(id), performances: roles.map((role) => performance(id, role)) });
const voiced = (credit) => ({ performer: credit.performer, performances: [credit] });
const cast = (items) => ({ characters: { items: [], total: 0, availability: 'unavailable', coverage: 'unknown' }, performers: { items, total: items.length, availability: 'available', coverage: 'complete' } });

test('API fixture의 캐릭터와 성우 참조를 연결하고, 성우 표시 설정은 보조 정보에만 적용한다', () => {
  const cards = creditCards(fixture.catalog.credits);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].performances.length, 2);
  assert.equal(cards[1].performances.length, 0);
  assert.equal(characterCreditPresentation(cards[0]).tertiary, '성우: Actor One 외 1명');
  assert.equal(characterCreditPresentation(cards[0], false).tertiary, '');
  assert.equal(cards[0].performances[0].language, 'ja');
  assert.equal(contract.info.version, 'credits-2,titles-2,publication-2,tracking-1,contributors-1,screen-3,game-3,relations-1,overview-2,items-1,structure-1,classification-1,summary-1,watches-1,library-1,preview-1,activity-1,people-1');
});

test('서버가 묶은 사람마다 카드 하나에 모든 배역을 보이고, 인원은 서버가 아는 수로 센다', () => {
  // Grouping by person, and never by name, is the server's (see tests_credits).
  const cards = creditCards(cast([person('1', ['First', 'Second']), person('2', ['Third'])]));
  assert.equal(cards.length, 2);
  assert.equal(cards[0].performances.length, 2);
  assert.equal(characterCreditPresentation(cards[0]).secondary, 'First, Second');
  assert.equal(characterCreditPresentation(cards[0], false).primary, 'Same name');
  assert.equal(characterCreditPresentation(cards[1], false).tertiary, '8화 출연');
  assert.equal(tmdbDepartmentLabel('Acting'), '연기');
  assert.equal(creditCountLabel({ total: 14, coverage: 'complete' }), '14명');
  assert.equal(creditCountLabel({ total: 25, coverage: 'partial' }), '25명+');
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
    '../../lib/format': loadSource('src/lib/format.ts'),
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000, STABLE_MEDIA_CACHE_TTL_MS: 1000 },
    '../../lib/queryKeys': { queryKeys: { characters: { detail: (...parts) => parts } } },
    './characterPresentation': presentation
  }).CharacterSection;
}
const renderedText = (renderer) => JSON.stringify(renderer.toJSON());

test('실제 캐릭터 화면은 다중 성우의 원어 이름과 링크를 보존한다', async () => {
  // A birthday without its year, and an age as the provider words it.
  const detail = { entity_type: 'character', name: 'Hero', native_name: '勇者', alternative_names: [], description: null, gender: null, birth_date: { value: '--05-03', precision: 'month_day', basis: 'reported' }, age: '17', height: null, blood_type: null, image_url: null, external_url: null, appearances: [] };
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(detail), { credits: fixture.catalog.credits, mediaProviderId: '1', mediaType: 'anime', onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: true } })); });
  await act(async () => renderer.root.findAllByType('button')[0].props.onClick());
  assert.match(renderedText(renderer), /Actor One/);
  assert.match(renderedText(renderer), /Actor Two/);
  assert.match(renderedText(renderer), /声優一/);
  assert.ok(renderedText(renderer).includes('"children":["생일"]},{"type":"dd","props":{},"children":["05-03"]'));
  assert.match(renderedText(renderer), /17세/);
  assert.equal(renderer.root.findAllByType('a')[0].props.href, 'https://anilist.co/staff/20');
  await act(async () => renderer.unmount());
});

test('실제 인물 화면은 인물 정보를 한 번만 쓰고 현재 작품의 모든 배역을 정보 행에 합친다', async () => {
  const detail = { entity_type: 'person', name: 'Same name', image_url: null, description: 'Bio', occupations: ['Acting'], gender: 'Male', birth_date: { value: '1980-04-02', precision: 'day', basis: 'reported' }, death_date: null, home_town: null, external_url: null, appearances: [] };
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(detail), { credits: cast([person('1', ['First', 'Second'])]), mediaProviderId: '1', mediaType: 'tv', onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: false } })); });
  await act(async () => renderer.root.findAllByType('button')[0].props.onClick());
  const textOf = (node) => typeof node === 'string' ? node : node.children.map(textOf).join('|');
  const dialog = textOf(renderer.root.findByType('dl'));
  assert.match(dialog, /^배역\|First \(8화\)\|Second \(8화\)\|분야/);
  assert.match(renderedText(renderer), /남성/);
  // The age is worked out from the birthday on the day the dialog is read.
  assert.match(dialog, /생년월일\|1980-04-02/);
  assert.match(dialog, /나이\|\d+세/);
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
  credits.performers.items = credits.characters.items[0].performances.map(voiced);
  credits.characters.items = [];
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(null), { credits, mediaProviderId: '1', mediaType: 'anime', onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: true } })); });
  assert.equal(renderer.root.findAllByType('button').length, 0);
  assert.equal(renderer.root.findAllByType('a')[0].props.href, 'https://anilist.co/staff/20');
  await assert.rejects(catalog.getCharacterDetail(credits.performers.items[0].performer), /지원하지 않는/);
  await act(async () => renderer.unmount());
});

test('캐릭터와 연결되지 않은 성우도 성우 표시 설정을 따른다', async () => {
  const credits = structuredClone(fixture.catalog.credits);
  credits.performers.items = [...credits.characters.items[0].performances.map(voiced), person('3', ['Live role'])];
  credits.characters.items.forEach((item) => { item.performances = []; });
  assert.equal(creditCards(credits).filter((card) => card.kind === 'person').length, 3);
  assert.deepEqual(Array.from(creditCards(credits, false).filter((card) => card.kind === 'person').map((card) => card.performances[0].character_name)), ['Live role']);
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(null), { credits, mediaProviderId: '1', mediaType: 'anime', onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: false } })); });
  assert.doesNotMatch(renderedText(renderer), /Actor One|Actor Two/);
  assert.match(renderedText(renderer), /Live role/);
  await act(async () => renderer.unmount());
});

test('나이는 캐릭터는 제공처 표현대로, 인물은 생년월일로 읽는 날 기준으로 센다', () => {
  const { characterAge, personAge } = presentation;
  assert.deepEqual(['17', '17-18', 'Teens', '', null].map(characterAge), ['17세', '17-18세', 'Teens', '', '']);
  const day = (value) => ({ value, precision: 'day', basis: 'reported' });
  const today = new Date(2026, 9, 7);
  assert.equal(personAge(day('1980-10-07'), null, today), '46세');
  assert.equal(personAge(day('1980-10-08'), null, today), '45세');
  // A death fixes the age; dates without a day tell none.
  assert.equal(personAge(day('1950-03-01'), day('2020-02-28'), today), '69세');
  assert.equal(personAge({ value: '1980', precision: 'year', basis: 'reported' }, null, today), '');
  assert.equal(personAge(null, null, today), '');
});

test('연도 없는 생일은 날짜 형식에서 연도만 빼고 쓴다', () => {
  const { formatPartialDate } = loadSource('src/lib/format.ts');
  const birthday = { value: '--05-03', precision: 'month_day', basis: 'reported' };
  const formats = { 'yyyy-mm-dd': '05-03', 'yyyy.mm.dd': '05.03', 'dd/mm/yyyy': '03/05', 'mm/dd/yyyy': '05/03' };
  for (const [date_format, expected] of Object.entries(formats)) assert.equal(formatPartialDate(birthday, { date_format }), expected);
});
