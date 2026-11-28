import type { Messages } from "../ko";

export const tools: Messages["tools"] = {
  background: {
    color: "Color",
    black: "Black",
    charcoal: "Charcoal",
    navy: "Navy",
    burgundy: "Burgundy",
    forest: "Forest",
    sand: "Sand",
    ivory: "Ivory",
    white: "White"
  },
  board: {
    move: "Move {title}"
  },
  export: {
    failed: "Could not create image",
    loading: "Creating image",
    preview: "Generated collage image"
  },
  collage: {
    export: "Export image",
    noSpaceHint: "No empty slots left. Increase the board size or remove a title.",
    noSpace: "No empty slots",
    nothingNew: "No new titles to add",
    fillFailed: "Could not fill the board",
    partiallyFilled: "Added {added} of {total} titles",
    filled: "Added {added} titles",
    sidePanel: "Source list",
    works: "Titles",
    settingsTitle: "Collage settings",
    board: "Board",
    columns: "Columns",
    rows: "Rows",
    gap: "Gap",
    padding: "Padding",
    clear: "Clear board",
    belowPoster: "Below poster",
    heading: "Title",
    titleAndRecord: "Title + entry",
    recordHint: "Status and personal score are shown only for titles in your library.",
    headingPlaceholder: "e.g., Anime of the Year",
    sort: "Alignment",
    headingAlign: "Title alignment",
    left: "Left",
    center: "Center",
    right: "Right",
    empty: "Clear",
    emptyDescription: "Removes all {count} titles placed on the board."
  },
  cards: {
    description: "Arrange title posters in a grid and save them as an image."
  },
  shelf: {
    fill: "Auto-fill",
    search: "Search titles",
    group: "Group by",
    byStatus: "Status",
    byType: "Category",
    sort: "Sort by",
    highestScore: "Highest score",
    recent: "Recently updated",
    noMatches: "No matching titles",
    emptyList: "No titles in this list",
    emptyLibrary: "No titles in your library",
    add: "Add {title}"
  },
  image: {
    failed: "Could not generate image"
  }
};
