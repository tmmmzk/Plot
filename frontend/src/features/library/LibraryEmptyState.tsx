import { useT } from "../../i18n";
import { ActionButton } from "../../components/ui";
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
    <div className={libraryStyles.emptyState}>
      <div className={libraryStyles.emptyCopy}>
        <strong>{title ?? t("library.empty.title")}</strong>
        <p>{description ?? t("library.empty.description")}</p>
      </div>
      <ActionButton onClick={onOpenDiscover} variant="primary">{t("app.nav.discover")}</ActionButton>
    </div>
  );
}
