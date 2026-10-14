/** Joins the class names that are set, skipping the ones a condition left out. */
export function cx(...classNames: Array<string | false | null | undefined>) {
  return classNames.filter(Boolean).join(" ");
}
