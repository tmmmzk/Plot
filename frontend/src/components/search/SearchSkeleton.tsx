import { LoadingAnnouncement, SkeletonBlock } from "../ui/Skeleton";
import { cx } from "../../lib/cx";
import searchStyles from "./search.module.css";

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
    <div className={cx(searchStyles.card, layout === "rail" && searchStyles["is-rail"])}>
      <SkeletonBlock className={searchStyles.poster} />
      <div className={cx(searchStyles.skeletonTitleGroup, titleLines === 2 && searchStyles.skeletonTwoLineTitle)}>
        <SkeletonBlock className={searchStyles.skeletonTitle} />
        {titleLines === 2 && <SkeletonBlock className={cx(searchStyles.skeletonTitle, searchStyles.skeletonTitleSecondary)} />}
      </div>
      <div className={searchStyles.skeletonMetaGroup}>
        <SkeletonBlock className={searchStyles.skeletonMeta} />
        <SkeletonBlock className={cx(searchStyles.skeletonMeta, searchStyles.skeletonMetaSecondary)} />
      </div>
      {showAction && <SkeletonBlock className={searchStyles.skeletonAction} />}
    </div>
  );
}

export function SearchResultsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div aria-busy="true" className={cx(searchStyles.grid, "skeletonRegion")}>
      <LoadingAnnouncement>검색 결과를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <SearchResultCardSkeleton key={index} />
      ))}
    </div>
  );
}
