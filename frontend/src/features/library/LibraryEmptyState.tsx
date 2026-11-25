import { useT } from "../../i18n";
import { ActionButton, EmptyState } from "../../components/ui";
import libraryStyles from "./library.module.css";

export function LibraryEmptyState({
  description,
  onOpenDiscover,
  title
}: {
  description?: string;
  onOpenDiscover: () => void;
  title?: string;
}) {
  const t = useT();
  return (
    <EmptyState
      action={<ActionButton onClick={onOpenDiscover} variant="primary">{t("app.nav.discover")}</ActionButton>}
      className={libraryStyles.emptyState}
      description={description ?? t("library.empty.description")}
      title={title ?? t("library.empty.title")}
    />
  );
}
