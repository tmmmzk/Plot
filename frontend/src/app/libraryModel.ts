import { type Translate } from "../i18n";
import { getLatestEntries, getMediaCounts } from "../lib/librarySelectors";
import type { LibraryRecord } from "../types/library";

export type AppLibraryModel = {
  /** Each work's record, for finding a work and for the screens that show works. */
  library: LibraryRecord[];
  /** What a work's address is looked up in: each work's record, then its seasons'. An address names the work, which
   * any of its records carries, so a work the list holds only a season of is found too, such as a TV work another tab
   * added whose season card a library page opened. */
  addressable: LibraryRecord[];
  /** The home's cards: a card per record, a TV season's rather than the series that groups it, each work's and
   * season's latest playthrough. */
  cards: LibraryRecord[];
  counts: Record<string, number>;
  entriesById: Map<number, LibraryRecord>;
};

export function buildAppLibraryModel(t: Translate, allEntries: LibraryRecord[]): AppLibraryModel {
  const library = getLatestEntries(allEntries.filter((row) => row.scope.season_number === null));
  const cardEntries = allEntries.filter((row) => row.scope.kind !== "season_group");
  const cards = getLatestEntries(cardEntries);

  return {
    library,
    addressable: [...library, ...allEntries.filter((row) => row.scope.season_number !== null)],
    cards,
    counts: getMediaCounts(t, cards),
    entriesById: new Map(allEntries.map((item) => [item.id, item]))
  };
}
