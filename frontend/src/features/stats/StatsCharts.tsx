import { Bar, BarChart, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ReactNode } from "react";

import { Notice } from "../../components/ui";
import statsStyles from "./stats.module.css";

type ChartDatum = {
  key: string;
  name: string;
  value: number;
};

type ChartSeries = {
  key: string;
  label: string;
  color: string;
};

type ChartRow = Record<string, string | number>;

type StatsChartsProps = {
  mediaRatio: ChartDatum[];
  mediaSeries: ChartSeries[];
  mediaStatus: ChartRow[];
  progressRatio: ChartDatum[];
  scoreDistribution: ChartRow[];
  statusSeries: ChartSeries[];
};

export const chartTooltipStyle = {
  border: "none",
  background: "var(--panel)",
  color: "var(--text)",
  borderRadius: 12,
  boxShadow: "0 12px 30px rgba(0, 0, 0, 0.08)",
  fontSize: 12,
  fontWeight: 500
};

// The tooltip's heading, what the values are of, stands above them in bold.
export const chartTooltipLabelStyle = { fontWeight: 700 };

const barLegendStyle = { left: 0, paddingTop: 14, width: "100%" };
const donutLegendStyle = { left: 0, paddingTop: 12, width: "100%" };

export default function StatsCharts({
  mediaRatio,
  mediaSeries,
  mediaStatus,
  progressRatio,
  scoreDistribution,
  statusSeries
}: StatsChartsProps) {
  return (
    <>
      <div className={statsStyles.donutGrid}>
        <StatsPanel title="미디어 비율"><DonutChart data={mediaRatio} series={mediaSeries} /></StatsPanel>
        <StatsPanel title="진행 상황"><DonutChart data={progressRatio} series={statusSeries} /></StatsPanel>
      </div>

      <div className={statsStyles.barGrid}>
        <StatsPanel title="미디어 타입"><StackedBarChart data={mediaStatus} series={statusSeries} xKey="name" /></StatsPanel>
        <StatsPanel title="점수 분포"><StackedBarChart data={scoreDistribution} series={mediaSeries} xKey="score" /></StatsPanel>
      </div>
    </>
  );
}

function StatsPanel({ children, title }: { children: ReactNode; title: string }) {
  return <section className={statsStyles.chartPanel}><h2>{title}</h2>{children}</section>;
}

function DonutChart({ data, series }: { data: ChartDatum[]; series: ChartSeries[] }) {
  if (!data.length) {
    return <Notice>표시할 데이터가 없어요</Notice>;
  }
  const colors = Object.fromEntries(series.map((item) => [item.key, item.color]));
  return (
    <div className={statsStyles.donutChart}>
      <ResponsiveContainer height="100%" width="100%">
        <PieChart>
          <Pie data={data} dataKey="value" innerRadius="55%" nameKey="name" outerRadius="82%" paddingAngle={2} stroke="none">
            {data.map((entry) => <Cell fill={colors[entry.key] ?? "#cccccc"} key={entry.key} />)}
          </Pie>
          <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartTooltipLabelStyle} />
          <Legend align="center" iconSize={8} iconType="circle" verticalAlign="bottom" wrapperStyle={donutLegendStyle} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Bars along `xKey`, each stacking the series' values; the legend shows a series only when there are several. */
function StackedBarChart({ data, series, xKey }: { data: ChartRow[]; series: ChartSeries[]; xKey: string }) {
  if (!hasChartData(data)) {
    return <Notice>표시할 데이터가 없어요</Notice>;
  }
  return (
    <div className={statsStyles.barChart}>
      <ResponsiveContainer height="100%" width="100%">
        <BarChart data={data} margin={{ top: 12, right: 8, left: -20, bottom: 0 }}>
          <XAxis axisLine={false} dataKey={xKey} tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} />
          <YAxis allowDecimals={false} axisLine={false} tick={{ fill: "var(--muted)", fontSize: 12 }} tickLine={false} />
          <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: "var(--surface-subtle)" }} labelStyle={chartTooltipLabelStyle} />
          {series.length > 1 && (
            <Legend align="center" iconSize={8} iconType="circle" verticalAlign="bottom" wrapperStyle={barLegendStyle} />
          )}
          {series.map((item) => (
            <Bar dataKey={item.key} fill={item.color} key={item.key} name={item.label} stackId="stack" />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function hasChartData(data: ChartRow[]) {
  return data.some((row) => Object.values(row).some((value) => typeof value === "number" && value > 0));
}
