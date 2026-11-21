import { useT } from "../../i18n";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Bars } from "./ReplayChart";
import { hourName } from "./replayModel";
import { sunDrawing } from "./replaySun";
import styles from "./replay.module.css";

/** The panel's width, measured only when it changes. */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.round(element.clientWidth) || initial);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [initial]);
  return [ref, width] as const;
}

/**
 * Where the path swells and how much: toward the hovered hour, eased frame by frame so the swell grows and slides
 * along the path rather than jumping, and fades where the pointer leaves. Without motion it moves at once.
 */
function useSwell(active: number | null) {
  const [swell, setSwell] = useState({ center: 0, lift: 0 });
  const current = useRef(swell);
  useEffect(() => {
    const target = active === null ? null : active + 0.5;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const from = current.current;
      const ease = still ? 1 : 1 - Math.exp(-(now - last) / 70);
      last = now;
      // A swell that has faded starts where the pointer is, rather than sliding in from where it last was.
      const center = target === null ? from.center : from.lift < 0.05 ? target : from.center + (target - from.center) * ease;
      const lift = from.lift + ((target === null ? 0 : 1) - from.lift) * ease;
      current.current = { center, lift };
      setSwell(current.current);
      const settled = Math.abs(lift - (target === null ? 0 : 1)) < 0.005 && (target === null || Math.abs(center - target) < 0.005);
      if (!settled) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return swell;
}

/** The arc follows daylight, a point at the busiest hour; the hour hovered in the chart below swells it. */
function SunPath({ active, drawing, hours, peak, width }: {
  active: number | null;
  drawing: ReturnType<typeof sunDrawing>;
  hours: number[];
  peak: number;
  width: number;
}) {
  const t = useT();
  const id = useId().replace(/:/g, "");
  const { height, x, y } = drawing;
  const swell = useSwell(active);
  // A little thicker at the hovered hour, thinning back to the path's own weight over about an hour either side. Its
  // light is the same path three times as wide, blurred.
  const [arc, bloom] = useMemo(() => {
    const thickness = (hour: number) => 3.6 + 2.4 * swell.lift * Math.exp(-((hour - swell.center) ** 2) / 1.6);
    return [drawing.arc(thickness), drawing.arc((hour) => thickness(hour) * 3)];
  }, [drawing, swell]);
  // The warm light where the path crosses the horizon, at sunrise and sunset: a short glint along the path itself, so
  // it does not spread over the horizon as a round spot would.
  const flare = useMemo(
    () => drawing.arc((hour) => 6 * (Math.exp(-((hour - 6) ** 2) / 0.35) + Math.exp(-((hour - 18) ** 2) / 0.35))),
    [drawing]
  );
  const peakHour = peak + 0.5;
  return (
    <div className={styles.sun}>
      <svg aria-label={t("stats.recordingHours.peakLabel", { peak, days: hours[peak] })} height={height} role="img" viewBox={`0 0 ${width} ${height}`}>
        <defs>
          <linearGradient gradientUnits="userSpaceOnUse" id={`${id}ground`} x1={x(0)} x2={x(24)}>
            <stop offset="0" stopColor="var(--sun-ground)" stopOpacity="0" />
            <stop offset="0.02" stopColor="var(--sun-ground)" stopOpacity="0.6" />
            <stop offset="0.18" stopColor="var(--sun-ground)" stopOpacity="0.8" />
            <stop offset="0.46" stopColor="var(--sun-ground)" stopOpacity="1" />
            <stop offset="0.64" stopColor="var(--sun-ground)" stopOpacity="0.96" />
            <stop offset="0.82" stopColor="var(--sun-ground)" stopOpacity="0.8" />
            <stop offset="0.98" stopColor="var(--sun-ground)" stopOpacity="0.6" />
            <stop offset="1" stopColor="var(--sun-ground)" stopOpacity="0" />
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id={`${id}day`} x1={x(0)} x2={x(24)}>
            {[
              [0, "night"], [0.4, "night"], [5, "dawn"], [6, "rise"], [6.75, "morning"], [9, "day"], [12, "noon"],
              [15, "day"], [16.5, "afternoon"], [18, "set"], [19.5, "dusk"], [21, "evening"], [23.6, "night"], [24, "night"]
            ].map(([hour, color]) => <stop key={hour} offset={Number(hour) / 24} stopColor={`var(--sun-${color})`} stopOpacity={hour === 0 || hour === 24 ? 0 : 1} />)}
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id={`${id}depth`} x1="0" x2="0" y1={height * 0.38} y2={height * 0.9}>
            <stop offset="0" stopColor="white" />
            <stop offset="0.35" stopColor="white" stopOpacity="0.85" />
            <stop offset="0.7" stopColor="white" stopOpacity="0.4" />
            <stop offset="1" stopColor="white" stopOpacity="var(--sun-night-opacity)" />
          </linearGradient>
          <mask id={`${id}below`} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
            <rect width={width} height={height} fill={`url(#${id}depth)`} />
          </mask>
          <linearGradient gradientUnits="userSpaceOnUse" id={`${id}edgeFade`} x1={x(0)} x2={x(24)}>
            <stop offset="0" stopColor="white" stopOpacity="0" />
            <stop offset="0.017" stopColor="white" />
            <stop offset="0.983" stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </linearGradient>
          <mask id={`${id}edges`} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
            <rect width={width} height={height} fill={`url(#${id}edgeFade)`} />
          </mask>
          <radialGradient id={`${id}pointSurface`}>
            <stop offset="0" stopColor="var(--sun-point-center)" />
            <stop offset="0.75" stopColor="var(--sun-point)" />
            <stop offset="1" stopColor="var(--sun-point)" stopOpacity="var(--sun-point-edge-opacity)" />
          </radialGradient>
          <radialGradient id={`${id}pointLight`}>
            <stop offset="0" stopColor="var(--sun-point-light)" stopOpacity="0.6" />
            <stop offset="0.22" stopColor="var(--sun-point-light)" stopOpacity="0.34" />
            <stop offset="0.48" stopColor="var(--sun-point-light)" stopOpacity="0.1" />
            <stop offset="1" stopColor="var(--sun-point-light)" stopOpacity="0" />
          </radialGradient>
          <filter id={`${id}glow`} filterUnits="userSpaceOnUse" x="-20" y="-20" width={width + 40} height={height + 40}>
            <feGaussianBlur stdDeviation="3" />
          </filter>
        </defs>
        {/* The horizon as a rim of light: its band blurred under its own sharp line. */}
        <path className={styles.sunRim} d={drawing.horizon} fill={`url(#${id}ground)`} filter={`url(#${id}glow)`} />
        <path d={drawing.horizon} fill={`url(#${id}ground)`} />
        <g mask={`url(#${id}below)`}>
          <path className={styles.sunBloom} d={bloom.fill} fill={`url(#${id}day)`} filter={`url(#${id}glow)`} />
          <path d={arc.fill} fill={`url(#${id}day)`} />
          <path className={styles.sunSheen} d={arc.edge} mask={`url(#${id}edges)`} />
        </g>
        <path className={styles.sunFlare} d={flare.fill} filter={`url(#${id}glow)`} />
        {/* Pixel-sized and circular: the point's light must not stretch with the timeline. */}
        <circle className={styles.sunPointLight} cx={x(peakHour)} cy={y(peakHour)} fill={`url(#${id}pointLight)`} r="20" />
        <circle className={styles.sunPoint} cx={x(peakHour)} cy={y(peakHour)} fill={`url(#${id}pointSurface)`} r="5.4" />
      </svg>
    </div>
  );
}

/**
 * When the year's activity was recorded, which is mostly when it was watched: the day's sun path over the hours' bars.
 * A day counts once for each hour it had activity, so an evening of catching up counts once. The bar under the pointer
 * swells the path at its hour.
 */
export function RecordingHours({ hours, peak }: { hours: number[]; peak: number }) {
  const t = useT();
  const [active, setActive] = useState<number | null>(null);
  const [ref, width] = useWidth(600);
  const drawing = useMemo(() => sunDrawing(width), [width]);
  // The same bars while the pointer moves, so hovering redraws only the path.
  const bars = useMemo(() => hours.map((value, hour) => ({ label: t("stats.recordingHours.hour", { hour }), value, highlight: hour === peak })), [t, hours, peak]);
  return (
    <figure className={styles.hours}>
      <figcaption className={styles.lead}>{t("stats.recordingHours.lead", { hour: hourName(t, peak) })}</figcaption>
      {/* The path lies behind the chart's stretch above the bars, so pointing at the path points at its hour's bar. */}
      <div className={styles.sunChart} ref={ref}>
        <SunPath active={active} drawing={drawing} hours={hours} peak={peak} width={width} />
        <Bars
          data={bars}
          height={64}
          onActiveChange={setActive}
          reach={drawing.height}
          unit={t("lists.rules.dayUnit")}
        />
      </div>
    </figure>
  );
}

