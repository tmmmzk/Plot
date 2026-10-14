import { cx } from "../../lib/cx";

export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={cx("skeletonBlock", className)} />;
}

export function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
}
