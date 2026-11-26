import { useT } from "../../i18n";
import { faSliders } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ActionButton, FormField, Select } from "../../components/ui";
import type { LibrarySort } from "../../lib/mediaDefinitions";
import type { UserPreferences } from "../../types/preferences";
import libraryStyles from "./library.module.css";
import { LibrarySearchField, type LibrarySearch } from "./LibrarySearch";

export function LibraryViewControls({
  duplicateDisplay,
  grouping,
  onDuplicateDisplayChange,
  onGroupingChange,
  onSortChange,
  search,
  sortBy
}: {
  duplicateDisplay: UserPreferences["duplicate_display"];
  grouping: UserPreferences["library_grouping"];
  onDuplicateDisplayChange: (value: UserPreferences["duplicate_display"]) => void;
  onGroupingChange: (value: UserPreferences["library_grouping"]) => void;
  onSortChange: (value: LibrarySort) => void;
  sortBy: LibrarySort;
  /** With room, the box leads the controls; folded, the screen shows it under the heading. */
  search?: LibrarySearch;
}) {
  const t = useT();
  const [optionsOpen, setOptionsOpen] = useState(false);
  return (
    <>
      <div className={libraryStyles.controls}>
        {search && <LibrarySearchField search={search} />}
        <label><span className="srOnly">{t("library.view.grouping")}</span><Select className={libraryStyles.controlSelect} aria-label={t("library.view.grouping")} value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">{t("library.view.byStatus")}</option><option value="none">{t("library.view.together")}</option></Select></label>
        <label><span className="srOnly">{t("library.view.playthroughs")}</span><Select className={libraryStyles.controlSelect} aria-label={t("library.view.playthroughs")} value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">{t("library.view.latest")}</option><option value="all">{t("library.view.all")}</option></Select></label>
        <label><span className="srOnly">{t("lists.view.sort")}</span><Select className={libraryStyles.controlSelect} aria-label={t("lists.view.sort")} value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">{t("lists.rules.recentlyUpdated")}</option><option value="title">{t("lists.rules.sortTitle")}</option><option value="release">{t("library.view.release")}</option><option value="progress">{t("library.view.progress")}</option></Select></label>
      </div>
      <ActionButton aria-label={t("library.view.options")} className={libraryStyles.viewOptionsButton} onClick={() => setOptionsOpen(true)} size="compact" type="button">
        <FontAwesomeIcon className={libraryStyles.viewOptionsIcon} icon={faSliders} /><span className={libraryStyles.viewOptionsLabel}>{t("library.view.options")}</span>
      </ActionButton>
      <DialogPresence>{optionsOpen && (
        <DialogFrame className={libraryStyles.filterDialog} title={t("library.view.title")} onClose={() => setOptionsOpen(false)}>
          <div className={libraryStyles.filterFields}>
            <FormField label={t("library.view.grouping")}>{(id) => <Select id={id} value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">{t("library.view.byStatus")}</option><option value="none">{t("library.view.together")}</option></Select>}</FormField>
            <FormField label={t("library.view.playthroughs")}>{(id) => <Select id={id} value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">{t("library.view.latest")}</option><option value="all">{t("library.view.all")}</option></Select>}</FormField>
            <FormField label={t("lists.view.sort")}>{(id) => <Select id={id} value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">{t("lists.rules.recentlyUpdated")}</option><option value="title">{t("lists.rules.sortTitle")}</option><option value="release">{t("library.view.release")}</option><option value="progress">{t("library.view.progress")}</option></Select>}</FormField>
          </div>
          <ActionButton variant="primary" className={libraryStyles.filterDone} onClick={() => setOptionsOpen(false)} size="large" type="button">{t("lists.share.done")}</ActionButton>
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
