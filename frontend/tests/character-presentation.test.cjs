const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const {
  characterCreditPresentation,
  characterDialogTitle,
  characterRoleLabel,
  characterSectionLabels,
  tmdbDepartmentLabel
} = loadSource('src/features/detail/characterPresentation.ts');

const credit = (overrides = {}) => ({
  provider_id: '10', name: 'Mark Scout', role: 'CAST', image_url: '/actor.jpg',
  voice_actor_id: '10', voice_actor_name: '애덤 스콧', voice_actor_image_url: '',
  voice_actor_language: '', credit_id: 'credit-1', episode_count: 19, ...overrides
});

test('TMDB 출연진은 배우를 먼저 보여 주고 배역과 회차를 보조 정보로 사용', () => {
  const presentation = characterCreditPresentation(credit(), 'tmdb');
  assert.equal(presentation.primary, '애덤 스콧');
  assert.equal(presentation.secondary, 'Mark Scout');
  assert.equal(presentation.tertiary, '19화 출연');
  assert.equal(characterSectionLabels('tmdb').heading, '출연진');
  assert.equal(characterSectionLabels('tmdb').loadingLabel, '출연자 상세 정보 로딩 중');
});

test('AniList 캐릭터 목록은 기본적으로 성우 정보를 표시한다', () => {
  const presentation = characterCreditPresentation(
    credit({ name: 'Violet Evergarden', role: 'MAIN', voice_actor_name: 'Yui Ishikawa', episode_count: null }),
    'anilist'
  );
  assert.equal(presentation.primary, 'Violet Evergarden');
  assert.equal(presentation.secondary, '주연');
  assert.equal(presentation.tertiary, '성우: Yui Ishikawa');
  assert.equal(characterRoleLabel('SUPPORTING'), '조연');
  assert.equal(characterSectionLabels('anilist').heading, '캐릭터');
});

test('성우 정보 숨기기는 AniList 목록만 숨기고 TMDB 출연 회차는 유지한다', () => {
  const character = credit({ name: 'Violet Evergarden', voice_actor_name: 'Yui Ishikawa' });
  assert.equal(characterCreditPresentation(character, 'anilist', false).tertiary, '');
  assert.equal(characterCreditPresentation(character, 'tmdb', false).tertiary, '19화 출연');
});

test('여러 성우가 있으면 목록에 나머지 인원을 알린다', () => {
  const character = credit({
    voice_actor_name: 'Actor One',
    voice_actors: [{ name: 'Actor One' }, { name: 'Actor Two' }]
  });
  assert.equal(characterCreditPresentation(character, 'anilist').tertiary, '성우: Actor One 외 1명');
});

test('TMDB 상세창 제목은 배역이 아니라 배우 이름이다', () => {
  const detail = { name: 'Mark Scout', performer: { name: '애덤 스콧' } };
  assert.equal(characterDialogTitle(detail, credit(), 'tmdb'), '애덤 스콧');
  assert.equal(characterDialogTitle(undefined, credit(), 'tmdb'), '애덤 스콧');
  assert.equal(characterDialogTitle(undefined, credit({ name: 'Violet Evergarden' }), 'anilist'), 'Violet Evergarden');
});

test('TMDB 인물의 known_for_department는 직업으로 단정하지 않고 분야로 번역한다', () => {
  assert.equal(tmdbDepartmentLabel('Acting'), '연기');
  assert.equal(tmdbDepartmentLabel('Sound'), '음향');
  assert.equal(tmdbDepartmentLabel('Crew'), '스태프');
  assert.equal(tmdbDepartmentLabel('Unknown Department'), 'Unknown Department');
});
