import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis } from "recharts";

import { chartTooltipLabelStyle, chartTooltipStyle } from "./StatsCharts";

export type ReplayBar = { label: string; value: number; highlight?: boolean };

/** Bars that name their value on hover, as the stats screen's charts do; the highlighted ones in full color. */
export default function ReplayBars({ data, height = 120, unit }: { data: ReplayBar[]; height?: number; unit: string }) {
  return (
    <div className="replayBars" style={{ height }}>
      <ResponsiveContainer height="100%" width="100%">
        <BarChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <XAxis axisLine={false} dataKey="label" interval="preserveStartEnd" minTickGap={12} tick={{ fill: "var(--muted)", fontSize: 11 }} tickLine={false} />
          {/* A short glide that slows as it arrives keeps up with the pointer; the default 0.4s trails behind it. Its value
          takes the text color: the bars' colors are set bar by bar, so the series has none of its own to give it. */}
          <Tooltip
            animationDuration={150}
            animationEasing="ease-out"
            contentStyle={chartTooltipStyle}
            itemStyle={{ color: "var(--text)" }}
            labelStyle={chartTooltipLabelStyle}
            cursor={{ fill: "var(--surface-subtle)" }}
            formatter={(value) => [`${value}${unit}`, ""]}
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
