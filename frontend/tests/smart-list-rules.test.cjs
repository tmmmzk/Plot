const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSource } = require('./load-source.cjs');

const definitions = loadSource('src/lib/mediaDefinitions.ts');
const format = loadSource('src/lib/format.ts', { Intl });
const plainRules = (value) => JSON.parse(JSON.stringify(value));
const rules = loadSource('src/features/lists/smartListRules.ts', {}, { '../../lib/mediaDefinitions': definitions, '../../lib/format': format });

test('스마트 리스트 조건은 입력 문자열을 API 값으로 바꾸고 빈 경계는 null로 보낸다', () => {
  const normalized = rules.normalizeSmartListRules({
    sort: 'score',
    conditions: [
      { field: 'status', values: ['completed'] },
      { field: 'score', min: '8.5', max: '' },
      { field: 'finished_on', min: '', max: '2026-12-31' },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(normalized)), {
    sort: 'score',
    conditions: [
      { field: 'status', values: ['completed'] },
      { field: 'score', min: 8.5, max: null },
      { field: 'finished_on', min: null, max: '2026-12-31' },
    ],
  });
});

test('저장된 조건은 입력 문자열로 편집하고, 다시 정규화하면 원래 규칙이 된다', () => {
  const saved = {
    sort: 'recent',
    conditions: [
      { field: 'status', values: ['completed'] },
      { field: 'score', min: 8.5, max: null },
      { field: 'finished_on', min: null, max: '2026-12-31' },
    ],
  };
  const draft = rules.smartListRulesDraft(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(draft.conditions.slice(1))), [
    { field: 'score', min: '8.5', max: '' },
    { field: 'finished_on', min: '', max: '2026-12-31' },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(rules.normalizeSmartListRules(draft))), saved);
});

test('빈 조건은 적용하지 않고, 값이 잘못된 범위만 막는다', () => {
  const valid = (...conditions) => rules.areSmartListRulesValid({ sort: 'recent', conditions });
  assert.equal(valid(), true);
  assert.equal(valid(rules.emptySmartListCondition('status'), rules.emptySmartListCondition('score')), true);
  assert.equal(valid({ field: 'score', min: '', max: '9' }), true);
  assert.equal(valid({ field: 'score', min: '9', max: '1' }), false);
  assert.equal(valid({ field: 'score', min: '11', max: '' }), false);
  assert.equal(valid({ field: 'repeats', min: '1.5', max: '' }), false);
  assert.equal(valid({ field: 'duration', min: '0', max: '' }), false);
  assert.equal(valid({ field: 'finished_on', min: '2026-12-31', max: '2026-01-01' }), false);
  assert.equal(valid({ field: 'finished_on', min: '2026-01-01', max: '2026-12-31' }), true);
  const genres = (count) => ({ field: 'genre', values: Array.from({ length: count }, (_, index) => `g${index}`) });
  assert.equal(rules.MAX_SMART_LIST_VALUES, 50);
  assert.equal(valid(genres(50)), true);
  assert.equal(valid(genres(51)), false);
  const normalized = rules.normalizeSmartListRules({
    sort: 'recent',
    conditions: [rules.emptySmartListCondition('genre'), { field: 'status', values: ['completed'] }, rules.emptySmartListCondition('score')],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(normalized.conditions)), [{ field: 'status', values: ['completed'] }]);
});

test('조건 요약은 선택지 이름과 범위 표현을 사용한다', () => {
  assert.equal(rules.describeSmartListCondition({ field: 'status', values: ['completed', 'in_progress'] }), '상태: 완료, 진행 중');
  assert.equal(rules.describeSmartListCondition({ field: 'score', min: 8, max: null }), '내 점수: 8점 이상');
  assert.equal(rules.describeSmartListCondition({ field: 'release_year', min: 2000, max: 2009 }), '출시 연도: 2000년 ~ 2009년');
  assert.equal(rules.describeSmartListCondition({ field: 'finished_on', min: '2026-01-01', max: null }), '종료 날짜: 2026.01.01부터');
  assert.equal(rules.describeSmartListCondition({ field: 'added_on', min: null, max: '2026-03-01' }), '추가한 날짜: 2026.03.01까지');
  assert.equal(rules.describeSmartListCondition({ field: 'format', values: ['TV', 'Main Game', 'Unknown'] }), '포맷: TV 시리즈, 본편, Unknown');
  assert.equal(rules.describeSmartListCondition({ field: 'release_status', values: ['ongoing'] }), '방영·연재 상태: 방영·연재 중');
  assert.equal(rules.describeSmartListCondition({ field: 'season', values: ['SPRING'] }), '방영 분기: 봄');
  assert.equal(rules.describeSmartListCondition({ field: 'duration', min: null, max: 30 }), '편당 러닝타임: 30분 이하');
  assert.equal(rules.describeSmartListCondition({ field: 'format', values: ['MOVIE', 'Mod'] }), '포맷: 영화·극장판, 모드');
  assert.equal(rules.describeSmartListCondition({ field: 'source', values: ['VIDEO_GAME', 'GAME'] }), '원작: 게임 원작, 보드·카드 게임 원작');
  assert.equal(rules.describeSmartListCondition({ field: 'has_score', values: ['no'] }), '점수 기록: 없음');
  assert.equal(rules.describeSmartListCondition({ field: 'has_notes', values: ['yes'] }), '메모: 있음');
  assert.equal(rules.describeSmartListCondition({ field: 'progress', min: 50, max: null }), '진행률: 50% 이상');
});

test('개수 제한은 개수를 비우면 적용하지 않고, 1~500의 정수만 허용한다', () => {
  const draft = (count) => ({ sort: 'title', conditions: [], limit: { count, by: 'score' } });
  assert.equal(rules.areSmartListRulesValid(draft('')), true);
  assert.equal(rules.areSmartListRulesValid(draft('10')), true);
  assert.equal(rules.areSmartListRulesValid(draft('500')), true);
  assert.equal(rules.areSmartListRulesValid(draft('0')), false);
  assert.equal(rules.areSmartListRulesValid(draft('501')), false);
  assert.equal(rules.areSmartListRulesValid(draft('2.5')), false);
  assert.equal('limit' in rules.normalizeSmartListRules(draft('')), false);
  assert.deepEqual(JSON.parse(JSON.stringify(rules.normalizeSmartListRules(draft('10')))), {
    sort: 'title',
    conditions: [],
    limit: { count: 10, by: 'score' },
  });

  const saved = { sort: 'title', conditions: [], limit: { count: 20, by: 'finished' } };
  assert.deepEqual(JSON.parse(JSON.stringify(rules.smartListRulesDraft(saved).limit)), { count: '20', by: 'finished' });
  assert.deepEqual(JSON.parse(JSON.stringify(rules.normalizeSmartListRules(rules.smartListRulesDraft(saved)))), saved);
  assert.equal(rules.smartListRulesDraft({ sort: 'recent', conditions: [] }).limit, null);
  assert.equal(rules.describeSmartListLimit({ count: 10, by: 'score' }), '개수 제한: 내 점수 높은 순 10개');
});

test('언어는 저장된 코드를 한국어 이름으로 보여 주고, 모르는 코드는 그대로 둔다', () => {
  assert.equal(format.formatLanguage('en'), '영어');
  assert.equal(format.formatLanguage('ja'), '일본어');
  assert.equal(format.formatLanguage('yue'), '광둥어');
  assert.equal(format.formatLanguage('qqq'), 'qqq');
  assert.equal(format.formatLanguage(''), '');
  assert.equal(rules.describeSmartListCondition({ field: 'language', values: ['ko', 'en'] }), '언어: 한국어, 영어');
  assert.equal(rules.describeSmartListCondition({ field: 'page_count', min: 300, max: null }), '페이지 수: 300쪽 이상');
  assert.equal(rules.describeSmartListCondition({ field: 'episode_count', min: null, max: 13 }), '화수: 13화 이하');
});

test('스마트 리스트 조건 정의는 서버 규칙과 필드·값·범위·상한이 같다', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '../../backend/apps', file), 'utf8');
  const server = read('media/smart_lists.py');
  const block = (name) => server.slice(server.indexOf(`\n${name}`), server.indexOf('\n}', server.indexOf(`\n${name}`)));
  const keysOf = (name) => [...block(name).matchAll(/^ {4}"(\w+)":/gm)].map((match) => match[1]);
  const constant = (source, name) => Number(source.match(new RegExp(`^${name} = ([\\d_]+)$`, 'm'))[1].replace(/_/g, ''));
  const numbers = {
    MAX_REPEATS: constant(read('media/tracking_state.py'), 'MAX_REPEATS'),
    MAX_COUNT: constant(read('media/media_summary.py'), 'MAX_COUNT')
  };
  const bound = (expression) => expression === 'None' ? undefined : numbers[expression] ?? Number(expression.replace(/^Decimal\((\d+)\)$/, '$1').replace(/_/g, ''));
  const quoted = (text) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  // Values made inside the loaded module belong to another realm, so compare plain copies.
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const definitions = plain(rules.smartListFieldDefinitions);

  const choiceKeys = keysOf('CHOICE_FIELDS');
  const presenceKeys = keysOf('PRESENCE_FIELDS');
  const facetKeys = keysOf('FACET_FIELDS');
  const ranges = [...block('RANGE_FIELDS').matchAll(/^ {4}"(\w+)": \("[^"]+", "(\w+)", (.+?), (.+)\),$/gm)];
  const serverFields = [...choiceKeys, ...presenceKeys, ...facetKeys, ...ranges.map((match) => match[1])];
  assert.deepEqual(Object.keys(definitions).sort(), [...serverFields].sort());
  // Every field is offered exactly once in the add menu.
  assert.deepEqual(plain(rules.smartListFieldGroups).flatMap((group) => group.fields).sort(), [...serverFields].sort());

  for (const line of block('CHOICE_FIELDS').split('\n').filter((row) => /^ {4}"/.test(row))) {
    const [field, , ...allowed] = quoted(line);
    const fixed = !line.includes('None)');
    assert.equal(definitions[field].kind, fixed ? 'choice' : 'options', field);
    // Values spelled out on the server must be the ones offered; enum-backed ones are checked by the API tests.
    if (fixed && allowed.length) assert.deepEqual(definitions[field].options.map((option) => option.value).sort(), allowed.sort(), field);
  }
  const presenceValues = quoted(server.match(/^PRESENCE_VALUES = (.+)$/m)[1]);
  for (const field of presenceKeys) assert.deepEqual(definitions[field].options.map((option) => option.value), presenceValues, field);
  for (const field of facetKeys) assert.equal(definitions[field].kind, 'options', field);
  for (const [, field, kind, lower, upper] of ranges) {
    const definition = definitions[field];
    assert.equal(definition.kind, 'range', field);
    assert.equal(definition.input, kind === 'date' ? 'date' : 'number', field);
    assert.deepEqual([definition.min, definition.max], [bound(lower), bound(upper)], field);
    if (kind === 'integer') assert.equal(definition.step, 1, field);
  }

  assert.equal(rules.MAX_SMART_LIST_VALUES, constant(server, 'MAX_VALUES'));
  assert.equal(rules.MAX_SMART_LIST_LIMIT, constant(server, 'MAX_SMART_LIST_ITEMS'));
  assert.deepEqual(plain(rules.smartListLimitOrderOptions).map((option) => option.value), quoted(server.match(/^LIMIT_ORDERS = (.+)$/m)[1]));
  assert.deepEqual(plain(rules.smartListSortOptions).map((option) => option.value).sort(), keysOf('SORT_ORDERS').sort());
  assert.deepEqual(plain(rules.smartListDatePeriodOptions).map((option) => option.value).filter(Boolean), quoted(server.match(/^DATE_PERIODS = (.+)$/m)[1]));
  assert.equal(rules.MAX_SMART_LIST_PERIOD_DAYS, constant(server, 'MAX_PERIOD_DAYS'));
});

test('날짜 조건은 오늘 기준 기간을 쓸 수 있고, 며칠 기간은 일수가 있어야 적용된다', () => {
  const draft = (condition) => ({ sort: 'recent', conditions: [{ field: 'finished_on', min: '2026-01-01', max: '', ...condition }] });
  const normalized = (condition) => plainRules(rules.normalizeSmartListRules(draft(condition))).conditions;
  // A period replaces the typed dates, which stay in the draft for switching back.
  assert.deepEqual(normalized({ period: 'this_year' }), [{ field: 'finished_on', period: 'this_year' }]);
  assert.deepEqual(normalized({ period: 'last_days', days: '30' }), [{ field: 'finished_on', period: 'last_days', days: 30 }]);
  assert.deepEqual(normalized({ period: 'before_days', days: '' }), []);
  assert.deepEqual(normalized({}), [{ field: 'finished_on', min: '2026-01-01', max: null }]);
  assert.equal(rules.areSmartListRulesValid(draft({ period: 'last_days', days: '0' })), false);
  assert.equal(rules.areSmartListRulesValid(draft({ period: 'last_days', days: '36501' })), false);
  assert.equal(rules.areSmartListRulesValid(draft({ period: 'last_days', days: '1.5' })), false);
  assert.equal(rules.areSmartListRulesValid(draft({ period: 'this_month', min: '2026-12-31', max: '2026-01-01' })), true);

  const saved = { sort: 'recent', conditions: [{ field: 'added_on', period: 'before_days', days: 365 }] };
  assert.deepEqual(plainRules(rules.normalizeSmartListRules(rules.smartListRulesDraft(saved))), saved);
  assert.equal(rules.describeSmartListCondition({ field: 'finished_on', period: 'this_year' }), '종료 날짜: 올해');
  assert.equal(rules.describeSmartListCondition({ field: 'added_on', period: 'last_days', days: 30 }), '추가한 날짜: 최근 30일');
  assert.equal(rules.describeSmartListCondition({ field: 'added_on', period: 'before_days', days: 365 }), '추가한 날짜: 365일보다 전');
  assert.equal(rules.describeSmartListCondition({ field: 'upcoming_release', values: ['yes'] }), '다가오는 공개 일정: 있음');
});
