import { lazy, Suspense } from "react";

import type { ReplayBar } from "./ReplayBars";

const ReplayBars = lazy(() => import("./ReplayBars"));

/** Replay's bar charts, whose chart library loads only when the page first shows one. */
export function Bars({ data, height = 120, onActiveChange, reach = 0, unit }: {
  data: ReplayBar[];
  height?: number;
  onActiveChange?: (index: number | null) => void;
  reach?: number;
  unit: string;
}) {
  return (
    <Suspense fallback={<div className="replayBars" style={{ height: height + reach }} />}>
      <ReplayBars data={data} height={height} onActiveChange={onActiveChange} reach={reach} unit={unit} />
    </Suspense>
  );
}

