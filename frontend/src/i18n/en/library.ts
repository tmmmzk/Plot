import type { Messages } from "../ko";

export const library: Messages["library"] = {
  category: {
    recordCount: "{count:title/titles} · {records:entry/entries}",
    emptyDescription: "{category}: find titles in Discover and add them to your library.",
    emptyTitle: "{category} library is empty",
    search: "Search {category} titles",
    searchPlaceholder: "Search titles",
    noMatches: "No matching titles"
  },
  empty: {
    description: "Find titles in Discover and add them to your library.",
    title: "No titles added yet"
  },
  view: {
    grouping: "Grouping",
    byStatus: "Group by status",
    together: "Show all together",
    playthroughs: "Repeat entries",
    latest: "Latest entry only",
    all: "All entries",
    release: "Release date",
    progress: "Progress",
    options: "View options",
    title: "Library view"
  },
  search: {
    subtitle: "{scope} search",
    noPageMatches: "No matching results on this page. Check the next page.",
    emptyPage: "No results on this page. You can go back to the previous page.",
    open: "Open"
  }
};
