import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { chartTooltipLabelStyle, chartTooltipStyle } from "./chartTooltip";

export type ChartBar = { label: string; value: number; highlight?: boolean };

// The room the chart leaves under its bars for their labels, and over them.
const AXIS_HEIGHT = 30;
const TOP_MARGIN = 4;

/**
 * Bars that name their value on hover, as the stats screen's charts do; the highlighted ones in full color. The bar
 * under the pointer is told to `onActiveChange`, so a drawing beside the chart can follow it. `reach` stretches the
 * chart that many pixels up while its bars keep to `height`, so a drawing laid behind that stretch answers the pointer
 * as the bars do.
 */
export default function HoverBars({ className, data, format, formatLabel, height = 120, onActiveChange, reach = 0 }: {
  className?: string;
  data: ChartBar[];
  /** The value as the tooltip names it, such as "3시간". */
  format: (value: number, bar: ChartBar) => string;
  /** The tooltip's heading when it says more than the label under the bar, such as "9점" over "9". */
  formatLabel?: (label: string) => string;
  height?: number;
  onActiveChange?: (index: number | null) => void;
  reach?: number;
}) {
  const plot = height - AXIS_HEIGHT - TOP_MARGIN;
  const most = Math.max(1, ...data.map((bar) => bar.value));
  return (
    <div className={className} style={{ height: height + reach, minWidth: 0 }}>
      <ResponsiveContainer height="100%" width="100%">
        <BarChart
          data={data}
          margin={{ top: TOP_MARGIN, right: 0, left: 0, bottom: 0 }}
          onMouseLeave={() => onActiveChange?.(null)}
          onMouseMove={(state) => onActiveChange?.(state.isTooltipActive && state.activeTooltipIndex !== null && state.activeTooltipIndex !== undefined ? Number(state.activeTooltipIndex) : null)}
        >
          <XAxis axisLine={false} dataKey="label" height={AXIS_HEIGHT} interval="preserveStartEnd" minTickGap={12} tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} />
          {/* The tallest bar reaches only as high as `height` allows, the stretch above it left empty. The top is given
          exactly: left to the chart it is rounded up to a tidy number, and the bars come out shorter. */}
          <YAxis allowDataOverflow domain={[0, most * (plot + reach) / plot]} hide />
          {/* A short glide that slows as it arrives keeps up with the pointer; the default 0.4s trails behind it. Its value
          takes the text color: the bars' colors are set bar by bar, so the series has none of its own to give it. */}
          <Tooltip
            animationDuration={150}
            animationEasing="ease-out"
            contentStyle={chartTooltipStyle}
            itemStyle={{ color: "var(--text)" }}
            labelStyle={chartTooltipLabelStyle}
            // Over a stretch the drawing behind it answers the pointer, so no column is shaded.
            cursor={reach ? false : { fill: "var(--surface-subtle)" }}
            formatter={(value, _name, item) => [format(Number(value), item.payload as ChartBar), ""]}
            labelFormatter={formatLabel ? (label) => formatLabel(String(label)) : undefined}
            separator=""
          />
          <Bar dataKey="value" radius={[4, 4, 2, 2]}>
            {data.map((bar) => (
              <Cell fill="var(--accent)" fillOpacity={bar.highlight ? 1 : 0.32} key={bar.label} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
