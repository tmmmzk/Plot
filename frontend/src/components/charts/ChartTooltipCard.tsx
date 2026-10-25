import { chartTooltipLabelStyle, chartTooltipStyle } from "./chartTooltip";

/**
 * The tooltip a chart shows for the bar under the pointer: what it is in bold over its value, such as "9점" over
 * "3명 · 12%". The score charts give it to recharts, and the share bar draws it itself, so both look the same.
 */
export function ChartTooltipCard({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ ...chartTooltipStyle, margin: 0, padding: 10, whiteSpace: "nowrap" }}>
      <p style={{ ...chartTooltipLabelStyle, margin: 0 }}>{label}</p>
      <p style={{ margin: 0, padding: "4px 0" }}>{value}</p>
    </div>
  );
}
