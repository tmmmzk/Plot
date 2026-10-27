import { useMemo } from "react";

import { cx } from "../../lib/cx";
import styles from "./poster-wall.module.css";

const POSTER_HEIGHT_RATIO = 1.5;

// Choose the row offset that keeps repeated posters as far apart as possible in the wall.
function posterRowStride(sourceCount: number, columnCount: number, rowCount: number) {
  if (sourceCount <= 1) return 1;

  let bestStride = 1;
  let bestNearestDistance = -1;
  for (let stride = 1; stride < sourceCount; stride += 1) {
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let rowOffset = -(rowCount - 1); rowOffset < rowCount; rowOffset += 1) {
      for (let columnOffset = -(columnCount - 1); columnOffset < columnCount; columnOffset += 1) {
        if ((!rowOffset && !columnOffset) || (columnOffset + rowOffset * stride) % sourceCount !== 0) continue;
        const distance = columnOffset ** 2 + (rowOffset * POSTER_HEIGHT_RATIO) ** 2;
        nearestDistance = Math.min(nearestDistance, distance);
      }
    }
    if (nearestDistance > bestNearestDistance) {
      bestNearestDistance = nearestDistance;
      bestStride = stride;
    }
  }
  return bestStride;
}

/**
 * Posters shuffled into staggered columns, as behind the sign-in screen. Where it sits, how large its posters are and
 * how far it tilts come from `className`, through the `--poster-wall-*` variables.
 */
export function PosterWall({ className, columnCount, eagerCount = 0, rowCount, sources }: {
  className?: string;
  columnCount: number;
  /** How many posters of the first row load at once rather than when near the screen. */
  eagerCount?: number;
  rowCount: number;
  sources: string[];
}) {
  const uniqueSources = useMemo(() => [...new Set(sources)], [sources]);
  const columns = useMemo(() => {
    if (!uniqueSources.length) return [];
    const shuffled = [...uniqueSources];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    const rowStride = posterRowStride(shuffled.length, columnCount, rowCount);
    return Array.from({ length: columnCount }, (_, columnIndex) =>
      Array.from({ length: rowCount }, (_, rowIndex) => {
        const src = shuffled[(columnIndex + rowIndex * rowStride) % shuffled.length];
        const eager = rowIndex === 0 && columnIndex < eagerCount;
        return { eager, src };
      })
    );
  }, [columnCount, rowCount, uniqueSources, eagerCount]);

  return (
    <div
      aria-hidden="true"
      className={cx(styles.wall, className)}
      data-empty={!columns.length || undefined}
      data-sparse={(uniqueSources.length > 0 && uniqueSources.length < rowCount) || undefined}
    >
      {columns.map((posters, columnIndex) => (
        <div className={styles.column} key={columnIndex}>
          <div className={styles.set}>
            {posters.map(({ eager, src }, posterIndex) => (
              <span className={styles.tile} key={posterIndex}>
                <img
                  alt=""
                  decoding="async"
                  draggable={false}
                  fetchPriority={eager ? "high" : "auto"}
                  loading={eager ? "eager" : "lazy"}
                  onError={(event) => { event.currentTarget.style.visibility = "hidden"; }}
                  src={src}
                />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
