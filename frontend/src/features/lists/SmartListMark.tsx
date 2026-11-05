import { useT } from "../../i18n";
import { faWandMagicSparkles } from "@fortawesome/free-solid-svg-icons";

import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import styles from "./lists.module.css";

/** The list screen's smart-list wand, beside a list's name where smart and plain lists sit together. */
export function SmartListMark() {
  const t = useT();
  return (
    <span aria-label={t("lists.metadata.smart")} className={styles.smartMark} role="img" title={t("lists.metadata.smart")}>
      <FontAwesomeIcon icon={faWandMagicSparkles} />
    </span>
  );
}
