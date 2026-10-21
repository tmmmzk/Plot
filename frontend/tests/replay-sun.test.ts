import { describe, expect, test } from "vitest";

import { sunDrawing } from "../src/features/stats/replaySun";

const widths = [280, 600, 1200];
const quarterHours = Array.from({ length: 97 }, (_, index) => index / 4);

// The ribbon's points run along the top and back along the bottom; the gap at an hour is its thickness there.
function thickness(fill: string, hour: number) {
  const points = fill.slice(1, -1).split("L").map((point) => point.split(",").map(Number));
  const step = Math.round(hour * 8);
  return points[points.length - 1 - step][1] - points[step][1];
}

describe.each(widths)("하루의 궤적 (폭 %ipx)", (width) => {
  const drawing = sunDrawing(width);

  test("6시/18시 → 지평선과 만남", () => {
    for (const hour of [6, 18]) expect(drawing.y(hour)).toBeCloseTo(drawing.horizonY(hour), 8);
  });

  test("낮 → 지평선 위, 밤 → 지평선 아래", () => {
    for (const hour of quarterHours.filter((hour) => hour > 6 && hour < 18)) expect(drawing.y(hour)).toBeLessThan(drawing.horizonY(hour));
    for (const hour of quarterHours.filter((hour) => hour < 6 || hour > 18)) expect(drawing.y(hour)).toBeGreaterThan(drawing.horizonY(hour));
  });

  test("12시 → 가장 높음, 0시와 24시 → 같은 높이", () => {
    for (const hour of quarterHours) expect(drawing.y(hour)).toBeGreaterThanOrEqual(drawing.y(12) - 1e-8);
    expect(drawing.y(0)).toBeCloseTo(drawing.y(24), 8);
  });

  test("좁은 화면 → 높이 대비 폭 비율 유지", () => {
    const riseToWidth = (drawing.y(0) - drawing.y(12)) / (drawing.x(24) - drawing.x(0));
    expect(riseToWidth).toBeLessThanOrEqual(0.16);
  });

  test("궤적이 위아래로 잘리지 않음", () => {
    for (const hour of [0.5, 6.5, 12.5, 18.5, 23.5]) {
      expect(drawing.y(hour)).toBeGreaterThan(4);
      expect(drawing.y(hour)).toBeLessThan(drawing.height - 4);
    }
  });

  test("부풀린 시간 → 그 근처만 두꺼워짐", () => {
    const plain = drawing.arc(() => 3.6);
    const swollen = drawing.arc((hour) => 3.6 + 2.4 * Math.exp(-((hour - 21.5) ** 2) / 1.6));
    expect(thickness(swollen.fill, 21.5)).toBeGreaterThan(thickness(plain.fill, 21.5) + 1.5);
    expect(thickness(swollen.fill, 12)).toBeCloseTo(thickness(plain.fill, 12), 2);
  });

  test("SVG 경로에 NaN/Infinity 없음", () => {
    const plain = drawing.arc(() => 3.6);
    for (const path of [plain.fill, plain.edge, drawing.horizon]) expect(path).not.toMatch(/NaN|Infinity/);
  });
});

test("한 시간 폭 = 차트 막대 한 칸 폭", () => {
  const drawing = sunDrawing(600);
  // 24 bars across 600px center each bar in its 25px band.
  for (let hour = 0; hour < 24; hour++) expect(drawing.x(hour + 0.5)).toBe((hour + 0.5) * 25);
  expect([drawing.x(0), drawing.x(24)]).toEqual([0, 600]);
});
