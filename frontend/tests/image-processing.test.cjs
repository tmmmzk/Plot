const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');

class TestBlob {
  constructor(parts, options = {}) { this.parts = parts; this.type = options.type || ''; }
}
class TestFile extends TestBlob {
  constructor(parts, name, options = {}) {
    super(parts, options);
    this.name = name;
    this.lastModified = options.lastModified;
  }
}

function loadImageProcessing({ canvas, effects = [], assigned = [] } = {}) {
  return loadSource('src/components/artwork/imageProcessing.ts', {
    Blob: TestBlob,
    File: TestFile,
    document: { createElement: () => canvas },
  }, {
    react: {
      useEffect: callback => { effects.push(callback()); },
      useState: initial => [initial, value => assigned.push(value)]
    }
  });
}

test('이미지 변환은 용도별 크기와 품질을 그대로 canvas에 전달한다', async () => {
  const draws = [];
  let blobOptions;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: (...args) => draws.push(args),
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low'
    }),
    toBlob: (callback, type, quality) => {
      blobOptions = { type, quality };
      callback(new TestBlob(['converted'], { type }));
    }
  };
  const { cropImageFile } = loadImageProcessing({ canvas });
  const source = new TestFile(['source'], 'portrait.png', { type: 'image/png' });
  const image = { id: 'image' };
  const output = await cropImageFile({
    area: { x: 2, y: 3, width: 40, height: 50 },
    errorMessage: 'failed', file: source, height: 512, image, quality: 0.9, width: 512
  });

  assert.equal(canvas.width, 512);
  assert.equal(canvas.height, 512);
  assert.deepEqual(draws[0], [image, 2, 3, 40, 50, 0, 0, 512, 512]);
  assert.deepEqual(blobOptions, { type: 'image/webp', quality: 0.9 });
  assert.equal(output.name, 'portrait-cropped.webp');
  assert.equal(output.type, 'image/webp');
});

test('canvas 변환 실패는 공통 오류로 거절되고 object URL은 정리된다', async () => {
  const effects = [];
  const assigned = [];
  const revoked = [];
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = value => revoked.push(value);
  try {
    const canvas = {
      getContext: () => ({ drawImage() {} }),
      toBlob: callback => callback(null)
    };
    const module = loadImageProcessing({ canvas, effects, assigned });
    const file = new TestFile(['source'], 'broken.png');
    module.useObjectUrl(file);
    assert.deepEqual(assigned, ['blob:preview']);
    effects[0]();
    assert.deepEqual(revoked, ['blob:preview']);
    await assert.rejects(
      module.cropImageFile({
        area: { x: 0, y: 0, width: 1, height: 1 }, errorMessage: 'conversion failed',
        file, height: 1, image: {}, quality: 0.98, width: 1
      }),
      /conversion failed/
    );
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});
