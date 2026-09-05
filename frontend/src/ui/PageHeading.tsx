import type { ReactNode } from "react";

export function PageHeading({ actions, title, subtitle }: { actions?: ReactNode; title: ReactNode; subtitle?: string }) {
  return (
    <header className="pageHeading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions}</header>
  );
}
