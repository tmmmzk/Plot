import type { ComponentProps, ComponentPropsWithoutRef } from "react";
import { ActionButton } from "../ui/ActionButton";
import { cx } from "../../lib/cx";
import searchStyles from "./search.module.css";

export function SearchGrid({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={cx(searchStyles.grid, className)} />;
}
export function SearchResultAction({ className, ...props }: ComponentProps<typeof ActionButton>) {
  return <ActionButton {...props} className={cx(searchStyles.action, className)} />;
}
