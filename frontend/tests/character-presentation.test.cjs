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
  // Short of the whole list the count is left out; the provider may have any number more.
  assert.equal(creditCountLabel({ total: 25, coverage: 'partial' }), null);
  // Credits stored before coverage was recorded, such as AniList's old six, may have more too.
  assert.equal(creditCountLabel({ total: 6, coverage: 'unknown' }), null);
});

const ui = { ActionButton: 'button', ActionLink: 'a', Notice: 'p', OverflowText: (props) => React.createElement(props.as ?? 'span', {}, props.children) };
const dialogFrame = { DialogFrame: (props) => React.createElement('section', { role: 'dialog', 'aria-label': props.title, 'data-stage': props.stage },
  props.onBack ? React.createElement('button', { className: 'dialogBack', onClick: props.onBack }) : null, props.children) };

// `pages` stands in for the server's whole list; each test reads it page by page as the dialog would.
function component(detail, pages = [{ items: [], next: null, state: 'complete' }]) {
  const reactQuery = {
    useQuery: () => ({ data: detail, isLoading: false, error: null, status: 'success' }),
    useInfiniteQuery: () => ({ data: { pages }, isPending: false, error: null, hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage() {}, refetch() {} }),
    useQueryClient: () => ({ resetQueries() {} })
  };
  const creditDetail = loadSource('src/features/detail/CreditDetail.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@fortawesome/free-solid-svg-icons': { faArrowUpRightFromSquare: {} },
    '@tanstack/react-query': reactQuery,
    '../../api/catalog': { getCharacterDetail() {}, supportsCreditDetail: catalog.supportsCreditDetail },
    '../../components/ui': ui,
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000, MEDIA_GC_TIME_MS: 1000 },
    '../../lib/format': loadSource('src/lib/format.ts'),
    '../../lib/queryKeys': { queryKeys: { characters: { detail: (...parts) => parts } } },
    './characterPresentation': presentation
  });
  const creditDialog = loadSource('src/features/detail/CreditDialog.tsx', { window: globalThis, document: { activeElement: null }, HTMLElement: class {}, IntersectionObserver: class { observe() {} disconnect() {} } }, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': reactQuery,
    '../../api/catalog': { getCatalogCredits() {} },
    '../../api/client': { ApiError: class extends Error {} },
    '../../api/library': { getItemCredits() {} },
    '../../components/dialog/DialogFrame': dialogFrame,
    '../../components/scroll/FadeScroll': { FadeScroll: (props) => React.createElement('div', {}, props.children) },
    '../../components/ui': ui,
    '../../lib/cache': { CLIENT_CACHE_TTL_MS: 1000, MEDIA_GC_TIME_MS: 1000 },
    '../../lib/queryKeys': { queryKeys: { library: { credits: (...parts) => parts }, providers: { catalogCredits: (...parts) => parts } } },
    './characterPresentation': presentation,
    './CreditDetail': creditDetail
  });
  return loadSource('src/features/detail/CharacterSection.tsx', {}, {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@fortawesome/free-solid-svg-icons': { faArrowUpRightFromSquare: {} },
    '../../components/dialog/DialogPresence': { DialogPresence: (props) => props.children },
    '../../components/ui': ui,
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: () => null },
    '../../components/scroll/DragScrollRail': { DragScrollRail: (props) => React.createElement('div', {}, props.heading, props.actions, props.children) },
    './characterPresentation': presentation,
    './CreditDetail': creditDetail,
    './CreditDialog': creditDialog
  }).CharacterSection;
}
const library = { kind: 'library', mediaId: 1, work: { provider: 'tmdb', url: 'https://www.themoviedb.org/tv/1' } };
// The cards that open a detail, not the rail's "전체 보기" buttons.
const cardButtons = (root) => root.findAll((node) => node.type === 'button' && node.props.className === 'characterItem');
const renderedText = (renderer) => JSON.stringify(renderer.toJSON());

test('실제 캐릭터 화면은 다중 성우의 원어 이름과 링크를 보존한다', async () => {
  // A birthday without its year, and an age as the provider words it.
  const detail = { entity_type: 'character', name: 'Hero', native_name: '勇者', alternative_names: [], description: null, gender: null, birth_date: { value: '--05-03', precision: 'month_day', basis: 'reported' }, age: '17', height: null, blood_type: null, image_url: null, external_url: null, appearances: [] };
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(detail), { credits: fixture.catalog.credits, source: library, onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: true } })); });
  await act(async () => cardButtons(renderer.root)[0].props.onClick({ currentTarget: null }));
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
  await act(async () => { renderer = create(React.createElement(component(detail), { credits: cast([person('1', ['First', 'Second'])]), source: library, onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: false } })); });
  await act(async () => cardButtons(renderer.root)[0].props.onClick({ currentTarget: null }));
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
  await act(async () => { renderer = create(React.createElement(component(null), { credits, source: library, onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: true } })); });
  assert.equal(cardButtons(renderer.root).length, 0);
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
  await act(async () => { renderer = create(React.createElement(component(null), { credits, source: library, onOpenRelated() {}, preferences: { ...definitions.defaultPreferences, show_voice_actor_info: false } })); });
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

test('전체 목록은 페이지마다 ID로 겹침을 거르고, ID 없는 카드와 성우 숨기기는 레일과 같게 다룬다', () => {
  const { creditPageCards, hasMoreCredits } = presentation;
  const twice = person('1', ['First']);
  const pages = [{ items: [twice, person('2', ['Second'])] }, { items: [twice, { performer: { ...entity('x'), ref: null }, performances: [performance('x', 'Nameless')] }, { performer: { ...entity('y'), ref: null }, performances: [performance('y', 'Nameless')] }] }];
  assert.deepEqual(Array.from(creditPageCards('person', pages).map((card) => card.performances[0].character_name)), ['First', 'Second', 'Nameless', 'Nameless']);
  const voice = { performer: entity('v'), performances: [{ ...performance('v', 'Voice'), performance_type: 'voice' }] };
  assert.equal(creditPageCards('person', [{ items: [voice] }], false).length, 0);
  assert.equal(creditPageCards('character', [{ items: fixture.catalog.credits.characters.items }]).length, 2);
  // The rail opens the whole list when it shows only part of what the work has.
  assert.equal(hasMoreCredits({ items: [1, 2], total: 2, coverage: 'complete' }), false);
  assert.equal(hasMoreCredits({ items: [1, 2], total: 14, coverage: 'complete' }), true);
  assert.equal(hasMoreCredits({ items: [1, 2], total: 2, coverage: 'partial' }), true);
  assert.equal(hasMoreCredits({ items: [1, 2], total: 2, coverage: 'unknown' }), true);
});

test('전체 보기에서 카드를 누르면 같은 창이 상세로 바뀌고, 뒤로 가면 목록으로 돌아온다', async () => {
  const detail = { entity_type: 'person', name: 'Bay Actor', image_url: null, description: null, occupations: [], gender: null, birth_date: null, death_date: null, home_town: null, external_url: null, appearances: [] };
  const credits = cast([person('1', ['First'])]);
  credits.performers.total = 60;
  const pages = [{ items: [person('1', ['First']), person('2', ['Second'])], next: 'cursor', state: 'complete' }, { items: [person('3', ['Third'])], next: null, state: 'complete' }];
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(detail, pages), { credits, source: library, onOpenRelated() {}, preferences: definitions.defaultPreferences })); });
  // The rail shows its first card and both ways into the whole list.
  assert.equal(cardButtons(renderer.root).length, 1);
  const openers = renderer.root.findAll((node) => node.type === 'button' && node.props['aria-haspopup'] === 'dialog' && node.props.className !== 'characterItem');
  assert.equal(openers.length, 2);
  await act(async () => openers[0].props.onClick());
  const dialog = () => renderer.root.findByProps({ role: 'dialog' });
  assert.equal(dialog().props['aria-label'], '출연진 60명');
  assert.equal(dialog().props['data-stage'], 'list');
  assert.equal(cardButtons(dialog()).length, 3);
  await act(async () => cardButtons(dialog())[2].props.onClick({ currentTarget: null }));
  assert.equal(dialog().props['data-stage'], 'detail');
  assert.equal(dialog().props['aria-label'], 'Bay Actor');
  // The list stays behind the detail, hidden, so its place and pages are kept.
  assert.equal(renderer.root.findByProps({ className: 'creditListBody' }).props.hidden, true);
  await act(async () => renderer.root.findByProps({ className: 'dialogBack' }).props.onClick());
  assert.equal(dialog().props['data-stage'], 'list');
  assert.equal(renderer.root.findByProps({ className: 'creditListBody' }).props.hidden, false);
  await act(async () => renderer.unmount());
});

test('AniList 작품의 전체 보기는 창 대신 성우까지 나오는 AniList 캐릭터 탭으로 연결한다', async () => {
  const credits = cast([person('1', ['First'])]);
  credits.performers.total = 60;
  const source = { kind: 'library', mediaId: 1, work: { provider: 'anilist', url: 'https://anilist.co/anime/1' } };
  let renderer;
  await act(async () => { renderer = create(React.createElement(component(null), { credits, source, onOpenRelated() {}, preferences: definitions.defaultPreferences })); });
  // Only the card itself still opens a detail; nothing opens a list.
  assert.equal(renderer.root.findAll((node) => node.type === 'button' && node.props['aria-haspopup'] === 'dialog' && node.props.className !== 'characterItem').length, 0);
  const links = renderer.root.findAll((node) => node.type === 'a' && node.props.href);
  assert.deepEqual(links.map((node) => node.props.href), ['https://anilist.co/anime/1/characters', 'https://anilist.co/anime/1/characters']);
  await act(async () => renderer.unmount());

  // Without its AniList address the work still never opens the dialog; only the count is shown.
  const unlinked = { ...source, work: { ...source.work, url: '' } };
  await act(async () => { renderer = create(React.createElement(component(null), { credits, source: unlinked, onOpenRelated() {}, preferences: definitions.defaultPreferences })); });
  assert.equal(renderer.root.findAll((node) => node.props.className?.includes?.('creditListButton') || node.props.className?.includes?.('characterMoreItem')).length, 0);
  assert.match(renderedText(renderer), /60명/);
  await act(async () => renderer.unmount());
});
