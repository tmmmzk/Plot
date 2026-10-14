import { type ComponentProps, type ComponentPropsWithoutRef, forwardRef } from "react";
import { OverflowText } from "../ui";
import { DragScrollRail } from "../scroll/DragScrollRail";
import { DragScrollRailSkeleton } from "../scroll/DragScrollRailSkeleton";
import { PosterCardTitle } from "./PosterCards";
import posterStyles from "./poster.module.css";

export function PosterShelfFrame({ className, ...props }: ComponentPropsWithoutRef<"section">) {
  return <section {...props} data-poster-shelf="" className={[posterStyles.shelf, className].filter(Boolean).join(" ")} />;
}
export function PosterGridFrame({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={[posterStyles.grid, className].filter(Boolean).join(" ")} />;
}
export const PosterCardSlot = forwardRef<HTMLElement, ComponentPropsWithoutRef<"article">>(function PosterCardSlot({ className, ...props }, ref) {
  return <article {...props} ref={ref} data-poster-card-slot="" className={[posterStyles.cardSlot, className].filter(Boolean).join(" ")} />;
});
export function PosterMetaRow({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={[posterStyles.metaRow, className].filter(Boolean).join(" ")} />;
}
export function PosterSummary({ className, ...props }: ComponentProps<typeof OverflowText>) {
  return <OverflowText {...props} data-poster-summary="" className={[posterStyles.summary, className].filter(Boolean).join(" ")} />;
}
export function PosterSeasonBadge({ className, ...props }: ComponentPropsWithoutRef<"span">) {
  return <span {...props} className={[posterStyles.seasonBadge, className].filter(Boolean).join(" ")} />;
}
export function PosterRail({ className, ...props }: Omit<ComponentProps<typeof DragScrollRail>, "className"> & { className?: string }) {
  return <DragScrollRail {...props} data-poster-rail="" className={[posterStyles.rail, className].filter(Boolean).join(" ")} />;
}
export function PosterRailSkeleton({ className, ...props }: ComponentProps<typeof DragScrollRailSkeleton>) {
  return <DragScrollRailSkeleton {...props} data-poster-rail="" className={[posterStyles.rail, className].filter(Boolean).join(" ")} />;
}
export function PosterPresentation({ className, placeholder, posterUrl, title }: { className?: string; placeholder: string; posterUrl: string; title: string }) {
  return <div className={[posterStyles.card, className].filter(Boolean).join(" ")} data-poster-card="">
    <span className={posterStyles.artwork} data-poster-artwork="">{posterUrl ? <img alt="" loading="lazy" src={posterUrl} /> : <span className="posterPlaceholder">{placeholder}</span>}</span>
    <PosterCardTitle title={title} />
  </div>;
}
