import { useT } from "../../i18n";
import type { ReactNode } from "react";

import { catalogCategory, getCategoryLabel } from "../../lib/mediaDefinitions";
import { spokenLabel } from "../../lib/format";
import type { SearchResult } from "../../types/media";
import { OverflowText } from "../ui";
import { cx } from "../../lib/cx";
import searchStyles from "./search.module.css";

export function SearchResultCard({
  action,
  layout = "grid",
  onOpen,
  posterOverlay,
  result,
  summary,
  summaryTitle,
  titleLines = 1
}: {
  action?: ReactNode;
  layout?: "grid" | "rail";
  onOpen: () => void;
  posterOverlay?: ReactNode;
  result: SearchResult;
  summary: string;
  summaryTitle?: string;
  titleLines?: 1 | 2;
}) {
  const t = useT();
  return (
    <article className={cx(searchStyles.card, layout === "rail" ? searchStyles["is-rail"] : "")}>
      <button
        aria-label={spokenLabel([t("common.searchResultCard.openDetail", { title: result.title }), summaryTitle || summary].filter(Boolean).join(" · "))}
        className={searchStyles.poster}
        onClick={onOpen}
        type="button"
      >
        {result.images.poster.url
          ? <img alt="" loading="lazy" src={result.images.poster.url} />
          : <span>{getCategoryLabel(t, catalogCategory(result))}</span>}
        {posterOverlay}
      </button>
      <button
        className={cx(searchStyles.resultTitle, titleLines === 2 ? searchStyles["is-multiline"] : "")}
        onClick={onOpen}
        type="button"
      >
        <OverflowText focusParent lines={titleLines} tooltip={result.title}>{result.title}</OverflowText>
      </button>
      <OverflowText className={searchStyles.resultSummary} lines={2} tooltip={summaryTitle || summary}>
        {summary}
      </OverflowText>
      {action}
    </article>
  );
}
