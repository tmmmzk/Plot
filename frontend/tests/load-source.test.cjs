const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

const fixture = 'tests/fixtures/unmocked-imports.ts';
const styles = { './register-theme': {}, './cover-style': {}, './poster-style': {} };
const loaded = (imports = {}) => loadSource(fixture, {}, { ...styles, ...imports });

test('mock 없는 부수효과 import는 주석이 붙어 있어도 불러올 때 실패한다', () => {
  for (const name of Object.keys(styles)) {
    const { [name]: _, ...others } = styles;
    assert.throws(() => loadSource(fixture, {}, others), (error) => error.message.includes(`unmocked side-effect import "${name}"`));
  }
});

test('mock 없는 import에서 값을 꺼내거나 키를 확인하면 실패한다', () => {
  const source = loaded();
  assert.throws(() => source.title('다시 본 영화'), /"formatTitle" from unmocked import "\.\/format"/);
  assert.throws(() => source.labelNames(), /key listing from unmocked import "\.\/labels"/);
  assert.throws(() => source.hasLabel(), /"movie" check from unmocked import "\.\/labels"/);
});

test('넘겨준 import는 그대로 쓴다', () => {
  const source = loaded({ './format': { formatTitle: (value) => `[${value}]` }, './labels': { movie: '영화' } });
  assert.equal(source.title('다시 본 영화'), '[다시 본 영화]');
  assert.deepEqual([...source.labelNames()], ['movie']);
  assert.equal(source.hasLabel(), true);
});

test('CSS Modules는 넘기지 않아도 클래스 이름을 그대로 돌려준다', () => {
  assert.equal(loaded().cardClass(), 'card');
});

test('클래스 이름 합치기(cx)는 넘기지 않아도 실제 구현을 쓴다', () => {
  assert.equal(loaded().wideCardClass(true), 'card wide');
  assert.equal(loaded().wideCardClass(false), 'card');
});
