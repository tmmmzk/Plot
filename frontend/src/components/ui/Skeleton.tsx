export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={["skeletonBlock", className].filter(Boolean).join(" ")} />;
}

export function LoadingAnnouncement({ children }: { children: string }) {
  return <span className="srOnly" role="status">{children}</span>;
}
