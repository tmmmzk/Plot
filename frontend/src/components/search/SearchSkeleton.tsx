import { LoadingAnnouncement, SkeletonBlock, SkeletonLine, SkeletonRegion } from "../ui/Skeleton";
import { cx } from "../../lib/cx";
import searchStyles from "./search.module.css";

/** One loading card, in a result card's own frame: its picture, title, summary and action. */
export function SearchResultCardSkeleton({
  layout = "grid",
  showAction = true,
  titleLines = 1
}: {
  layout?: "grid" | "rail";
  showAction?: boolean;
  titleLines?: 1 | 2;
}) {
  return (
    <div aria-hidden="true" className={cx(searchStyles.card, layout === "rail" && searchStyles["is-rail"])}>
      <SkeletonBlock className={searchStyles.poster} />
      <div className={searchStyles.resultTitle}>
        <div className={searchStyles.skeletonLines}>
          <SkeletonLine className={searchStyles.skeletonTitle} />
          {titleLines === 2 && <SkeletonLine className={searchStyles.skeletonTitleSecondary} />}
        </div>
      </div>
      <div className={searchStyles.resultSummary}>
        <div className={searchStyles.skeletonLines}>
          <SkeletonLine className={searchStyles.skeletonMeta} />
          <SkeletonLine className={searchStyles.skeletonMetaSecondary} />
        </div>
      </div>
      {showAction && <SkeletonBlock className={searchStyles.skeletonAction} />}
    </div>
  );
}

export function SearchResultsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <SkeletonRegion className={searchStyles.grid}>
      <LoadingAnnouncement>검색 결과를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <SearchResultCardSkeleton key={index} />
      ))}
    </SkeletonRegion>
  );
}
