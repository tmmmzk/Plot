import { useT } from "../../i18n";
import { faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";

import { TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { useSearchQuery } from "../../lib/searchQuery";
import libraryStyles from "./library.module.css";

/** A title search of the list shown, which finds cards the screen has not drawn. */
export type LibrarySearch = { label: string; value: string; onChange: (value: string) => void };

/** The search box's text, and what it searches for once typing pauses. */
export function useLibrarySearch(label: string) {
  const [value, setValue] = useState("");
  const query = useSearchQuery(value);
  const search: LibrarySearch = { label, value, onChange: setValue };
  return { search, query };
}

/** The search box, styled as the view's other controls. */
export function LibrarySearchField({ search }: { search: LibrarySearch }) {
  const t = useT();
  return (
    <label className={libraryStyles.searchControl}>
      <FontAwesomeIcon className={libraryStyles.searchIcon} icon={faMagnifyingGlass} />
      <TextInput aria-label={search.label} className={libraryStyles.searchInput} placeholder={t("library.category.searchPlaceholder")} type="search" value={search.value} onChange={(event) => search.onChange(event.target.value)} />
    </label>
  );
}
