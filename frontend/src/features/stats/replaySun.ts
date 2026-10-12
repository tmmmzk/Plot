/** Two shallow ribbons, measured in pixels so their weight stays the same at every screen width. */
export function sunDrawing(width: number) {
  // Keep a shallow arc on phones too; a fixed height makes the same path much steeper as it gets narrower.
  const height = Math.round(Math.max(58, Math.min(152, width * 0.17)));
  // Each hour as wide as its bar in the chart under the path, so an hour's stretch sits over its bar.
  const x = (hour: number) => hour / 24 * width;
  const horizon = (hour: number) => {
    const time = hour / 24;
    return height * (0.66 - 0.17 * 4 * time * (1 - time));
  };
  const y = (hour: number) => {
    const altitude = -Math.cos(hour / 12 * Math.PI);
    // Flatten the crest and let the night occupy less height than the day.
    const shoulder = altitude * (2 - Math.abs(altitude));
    return horizon(hour) - height * (0.26 + 0.05 * altitude) * shoulder;
  };
  const point = (px: number, py: number) => `${px.toFixed(2)},${py.toFixed(2)}`;
  const ribbon = (at: (hour: number) => number, thickness: (hour: number) => number) => {
    const upper: string[] = [];
    const lower: string[] = [];
    for (let step = 0; step <= 192; step++) {
      const hour = step / 8;
      // Offset along the normal, rather than vertically, to keep the shoulders as substantial as the crest.
      const slope = (at(hour + 0.01) - at(hour - 0.01)) / (x(hour + 0.01) - x(hour - 0.01));
      const radius = thickness(hour) / 2;
      const dy = radius / Math.hypot(1, slope);
      const dx = slope * dy;
      upper.push(point(x(hour) + dx, at(hour) - dy));
      lower.push(point(x(hour) - dx, at(hour) + dy));
    }
    return { fill: `M${upper.join("L")}L${lower.reverse().join("L")}Z`, edge: `M${upper.join("L")}` };
  };
  return {
    height, x, y, horizonY: horizon,
    horizon: ribbon(horizon, (hour) => 0.8 + 1.6 * Math.sin(Math.PI * hour / 24) ** 0.55).fill,
    // The path as a ribbon whose thickness may change along the day.
    arc: (thickness: (hour: number) => number) => ribbon(y, thickness)
  };
}

