import { lazy, Suspense } from "react";

import { countWord } from "../../i18n";
import type { ChartBar } from "../../components/charts/HoverBars";
import styles from "./replay.module.css";

const HoverBars = lazy(() => import("../../components/charts/HoverBars"));

/** Replay's bar charts, whose chart library loads only when the page first shows one. */
export function Bars({ data, height = 120, onActiveChange, reach = 0, unit }: {
  data: ChartBar[];
  height?: number;
  onActiveChange?: (index: number | null) => void;
  reach?: number;
  unit: string;
}) {
  return (
    <Suspense fallback={<div className={styles.bars} style={{ height: height + reach }} />}>
      <HoverBars className={styles.bars} data={data} format={(value) => `${value}${countWord(unit, value)}`} height={height} onActiveChange={onActiveChange} reach={reach} />
    </Suspense>
  );
}

