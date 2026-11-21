import { useT } from "../../i18n";
import { Fragment } from "react";
import { ActionButton } from "./ActionButton";
import styles from "./pagination.module.css";

// Unknown totals deliberately use previous/current/next, not a growing list of
// visited pages. Both modes use the same page number and navigation callback.
export function Pagination({ page, totalPages, hasNext, loading = false, onChange }: {
  page: number;
  totalPages?: number | null;
  hasNext: boolean;
  loading?: boolean;
  onChange: (page: number) => void;
}) {
  const t = useT();
  const last = totalPages == null ? null : Math.max(1, totalPages);
  if (page === 1 && !hasNext && (last === null || last === 1)) return null;
  const start = last === null ? 1 : Math.max(1, Math.min(page - 2, last - 4));
  const numbers = last === null ? [] : [...new Set([
    1, ...Array.from({ length: Math.min(5, last) }, (_, index) => start + index), last,
    ...(page > last ? [page] : [])
  ])];
  const change = (target: number) => { if (!loading && target !== page) onChange(target); };
  return <nav className={styles.pagination} aria-label={t("common.pagination.navigation")}>
    <ActionButton size="compact" disabled={loading || page <= 1} onClick={() => change(page - 1)}>{t("common.pagination.previous")}</ActionButton>
    {last === null ? <span className={styles.number} aria-current="page" aria-label={t("common.pagination.page", { page })}>{page}</span>
      : numbers.map((number, index) => <Fragment key={number}>
        {index > 0 && number - numbers[index - 1] > 1 && <span aria-hidden="true">…</span>}
        <ActionButton className={styles.number} size="compact" variant={number === page ? "primary" : "secondary"}
          aria-label={t("common.pagination.page", { page: number })} aria-current={number === page ? "page" : undefined}
          disabled={loading} onClick={() => change(number)}>{number}</ActionButton>
      </Fragment>)}
    <ActionButton size="compact" disabled={loading || !hasNext || (last !== null && page >= last)}
      onClick={() => { if (hasNext && (last === null || page < last)) change(page + 1); }}>{t("common.pagination.next")}</ActionButton>
  </nav>;
}
