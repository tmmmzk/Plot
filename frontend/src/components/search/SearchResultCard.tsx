import type { ReactNode } from "react";

import { getMediaTypeLabel } from "../../lib/media";
import type { SearchResult } from "../../types";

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
  return (
    <article className={`searchCard${layout === "rail" ? " is-rail" : ""}`}>
      <button
        aria-label={`${result.title} 상세 보기`}
        className="searchPoster"
        onClick={onOpen}
        type="button"
      >
        {result.poster_url
          ? <img alt="" loading="lazy" src={result.poster_url} />
          : <span>{getMediaTypeLabel(result.media_type)}</span>}
        {posterOverlay}
      </button>
      <button
        className={`searchResultTitle${titleLines === 2 ? " is-multiline" : ""}`}
        onClick={onOpen}
        title={result.title}
        type="button"
      >
        <span>{result.title}</span>
      </button>
      <span className="searchResultSummary" title={summaryTitle ?? summary}>{summary}</span>
      {action}
    </article>
  );
}
