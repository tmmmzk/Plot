import { type ComponentProps, forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import { IconButton } from "./IconButton";
import styles from "./page.module.css";

type PageScreenProps = HTMLAttributes<HTMLElement> & {
  as?: "main" | "section";
  /** A tool page (settings, stats) that keeps a readable width on a wide window. */
  utility?: boolean;
};

/** The frame of a routed screen: its spacing from the window edges and between its blocks. */
export const PageScreen = forwardRef<HTMLElement, PageScreenProps>(function PageScreen({ as: Element = "section", className = "", utility = false, ...props }, ref) {
  return <Element {...props} ref={ref} className={cx(styles.screen, utility && styles.utility, className)} />;
});

export function PageHeading({ actions, className = "", title, subtitle }: { actions?: ReactNode; className?: string; title: ReactNode; subtitle?: string }) {
  return (
    <header className={cx(styles.heading, className)}><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions}</header>
  );
}

/** A square icon button beside the page title. */
export function PageHeadingAction({ className = "", ...props }: ComponentProps<typeof IconButton>) {
  return <IconButton {...props} className={cx(styles.action, className)} />;
}
