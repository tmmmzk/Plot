import { LoadingAnnouncement, SkeletonBlock } from "../ui/Skeleton";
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
    <div className={[searchStyles.card, "searchSkeletonCard", layout === "rail" && searchStyles["is-rail"]].filter(Boolean).join(" ")}>
      <SkeletonBlock className={[searchStyles.poster, "searchSkeletonPoster"].filter(Boolean).join(" ")} />
      <div className="searchSkeletonTitleGroup" data-search-title-lines={titleLines}>
        <SkeletonBlock className="searchSkeletonTitle" />
        {titleLines === 2 && <SkeletonBlock className="searchSkeletonTitle searchSkeletonTitleSecondary" />}
      </div>
      <div className="searchSkeletonMetaGroup">
        <SkeletonBlock className="searchSkeletonMeta" />
        <SkeletonBlock className="searchSkeletonMeta searchSkeletonMetaSecondary" />
      </div>
      {showAction && <SkeletonBlock className="searchSkeletonAction" />}
    </div>
  );
}

export function SearchResultsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div aria-busy="true" className={[searchStyles.grid, "searchSkeletonGrid", "skeletonRegion"].filter(Boolean).join(" ")}>
      <LoadingAnnouncement>검색 결과를 불러오는 중입니다</LoadingAnnouncement>
      {Array.from({ length: count }, (_, index) => (
        <SearchResultCardSkeleton key={index} />
      ))}
    </div>
  );
}
