import { useT } from "../../i18n";
import { faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons";

import { LIBRARY_SEARCH_MAX_LENGTH } from "../../api/library";
import { TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { useSearchQuery } from "../../lib/searchQuery";
import libraryStyles from "./library.module.css";

/** A title search of the list shown, which finds cards the screen has not drawn. `status` is read out when it
 * changes, such as when nothing matches. */
export type LibrarySearch = {
  label: string;
  value: string;
  status: string;
  onChange: (value: string) => void;
};

/**
 * The search box over text the address holds, so going back to the screen brings the search back, and another
 * address (going back, the category's own link) shows its own. What is searched for follows the text once typing
 * pauses.
 */
export function useLibrarySearch(label: string, text: string, onTextChange: (text: string) => void) {
  const query = useSearchQuery(text);
  const box = { label, value: text, onChange: onTextChange };
  return { box, query };
}

/** The search box, styled as the view's other controls. */
export function LibrarySearchField({ search }: { search: LibrarySearch }) {
  const t = useT();
  return (
    <label className={libraryStyles.searchControl}>
      <FontAwesomeIcon className={libraryStyles.searchIcon} icon={faMagnifyingGlass} />
      <TextInput
        aria-label={search.label}
        className={libraryStyles.searchInput}
        maxLength={LIBRARY_SEARCH_MAX_LENGTH}
        placeholder={t("library.category.searchPlaceholder")}
        type="search"
        value={search.value}
        onChange={(event) => search.onChange(event.target.value)}
      />
      <span className="srOnly" role="status">{search.status}</span>
    </label>
  );
}
