const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

const { withParticle } = loadSource('src/lib/korean.ts');

test('조사는 마지막 글자의 받침을 보고 붙인다', () => {
  assert.deepEqual([['도서', '을'], ['애니메이션', '을'], ['영화', '이'], ['게임', '은'], ['만화', '과']].map((args) => withParticle(...args)), ['도서를', '애니메이션을', '영화가', '게임은', '만화와']);
  // 으로 drops its 으 after ㄹ as after a vowel.
  assert.deepEqual([['서울', '으로'], ['책장', '으로'], ['영화', '으로']].map((args) => withParticle(...args)), ['서울로', '책장으로', '영화로']);
});

test('영문과 숫자로 끝나는 이름은 읽는 소리로 조사를 고른다', () => {
  assert.deepEqual([['TV', '이'], ['MCU', '을'], ['Film', '을'], ['2026', '을'], ['시즌 2', '을'], ['시즌 3', '을']].map((args) => withParticle(...args)), ['TV가', 'MCU를', 'Film을', '2026을', '시즌 2를', '시즌 3을']);
  assert.deepEqual([['7', '으로'], ['10', '으로'], ['Mail', '으로']].map((args) => withParticle(...args)), ['7로', '10으로', 'Mail로']);
});
