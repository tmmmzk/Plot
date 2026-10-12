const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { sunDrawing } = loadSource('src/features/stats/replaySun.ts');

test('하루의 궤적은 6시·18시에 지평선과 만나고 12시에 가장 높다', () => {
  for (const width of [280, 600, 1200]) {
    const drawing = sunDrawing(width);
    for (const hour of [6, 18]) assert.ok(Math.abs(drawing.y(hour) - drawing.horizonY(hour)) < 1e-8);
    for (let hour = 0; hour <= 24; hour += 0.25) {
      assert.ok(drawing.y(hour) >= drawing.y(12) - 1e-8);
      if (hour > 6 && hour < 18) assert.ok(drawing.y(hour) < drawing.horizonY(hour));
      if (hour < 6 || hour > 18) assert.ok(drawing.y(hour) > drawing.horizonY(hour));
    }
    assert.ok(Math.abs(drawing.y(0) - drawing.y(24)) < 1e-8);
    // A phone must retain the shallow sweep instead of squeezing a desktop-height arc.
    const riseToWidth = (drawing.y(0) - drawing.y(12)) / (drawing.x(24) - drawing.x(0));
    assert.ok(riseToWidth <= 0.16);
  }
});

test('한 시간이 차트 막대 한 칸과 같은 폭이라 그 시간의 궤적이 그 막대 위에 놓인다', () => {
  const drawing = sunDrawing(600);
  // A chart of 24 bars across the same width centers each bar at the middle of its 25px band.
  for (let hour = 0; hour < 24; hour++) assert.equal(drawing.x(hour + 0.5), (hour + 0.5) * 25);
  assert.deepEqual([drawing.x(0), drawing.x(24)], [0, 600]);
});

test('궤적은 부풀린 시간 근처만 두꺼워지고, 비어 있는 SVG 좌표 없이 그린다', () => {
  const width = (ribbon, hour) => {
    // The ribbon's points run along the top and back along the bottom; the gap at an hour is its thickness there.
    const points = ribbon.fill.slice(1, -1).split('L').map((point) => point.split(',').map(Number));
    const step = Math.round(hour * 8);
    const [, top] = points[step];
    const [, bottom] = points[points.length - 1 - step];
    return bottom - top;
  };
  for (const size of [280, 600, 1200]) {
    const drawing = sunDrawing(size);
    const plain = drawing.arc(() => 3.6);
    const swollen = drawing.arc((hour) => 3.6 + 2.4 * Math.exp(-((hour - 21.5) ** 2) / 1.6));
    for (const path of [plain.fill, plain.edge, swollen.fill, drawing.horizon]) assert.doesNotMatch(path, /NaN|Infinity/);
    assert.ok(width(swollen, 21.5) > width(plain, 21.5) + 1.5);
    assert.ok(Math.abs(width(swollen, 12) - width(plain, 12)) < 0.01);
    for (const hour of [0.5, 6.5, 12.5, 18.5, 23.5]) assert.ok(drawing.y(hour) > 4 && drawing.y(hour) < drawing.height - 4);
  }
});
