import type { ComponentProps, ComponentPropsWithoutRef } from "react";
import { ActionButton } from "../ui/ActionButton";
import searchStyles from "./search.module.css";

export function SearchGrid({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div {...props} className={[searchStyles.grid, className].filter(Boolean).join(" ")} />;
}
export function SearchResultAction({ className, ...props }: ComponentProps<typeof ActionButton>) {
  return <ActionButton {...props} className={[searchStyles.action, className].filter(Boolean).join(" ")} />;
}
