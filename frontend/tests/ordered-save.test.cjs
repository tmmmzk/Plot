const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadSource } = require('./load-source.cjs');
const { PartialSaveError, runOrderedSave } = loadSource('src/lib/orderedSave.ts');

test('두 번째 저장이 실패하면 완료 단계와 서버 값을 보존해 남은 단계만 재시도한다', async () => {
  let detailsCalls = 0;
  let coverCalls = 0;
  let savedError;

  await assert.rejects(
    runOrderedSave(
      { title: '기존 제목', cover: '기존 표지' },
      [
        {
          key: 'details',
          run: async (current) => {
            detailsCalls += 1;
            return { ...current, title: '새 제목' };
          },
        },
        {
          key: 'cover',
          run: async () => {
            coverCalls += 1;
            throw new Error('표지 저장 실패');
          },
        },
      ],
    ),
    (error) => {
      savedError = error;
      return error instanceof PartialSaveError
        && error.message === '표지 저장 실패'
        && error.savedValue.title === '새 제목'
        && error.completedSteps.join(',') === 'details';
    },
  );

  const retried = await runOrderedSave(savedError.savedValue, [{
    key: 'cover',
    run: async (current) => {
      coverCalls += 1;
      return { ...current, cover: '새 표지' };
    },
  }]);

  assert.equal(detailsCalls, 1);
  assert.equal(coverCalls, 2);
  assert.deepEqual(retried.value, { title: '새 제목', cover: '새 표지' });
});
