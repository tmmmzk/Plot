import type { Messages } from "../ko";

export const app: Messages["app"] = {
  loading: {
    plot: "Loading Plot",
    setup: "Loading setup",
    screen: "Loading screen",
    list: "Loading list"
  },
  retry: "Try again",
  nav: {
    home: "Home",
    discover: "Discover",
    lists: "Lists",
    calendar: "Calendar",
    timeline: "Timeline",
    stats: "Stats",
    tools: "Tools",
    settings: "Settings",
    sidebar: "Plot navigation",
    library: "Library",
    libraryCategories: "Library categories",
    utility: "Account and settings",
    otherScreens: "Other screens",
    menu: "Navigation menu",
    openMenu: "Open menu",
    closeMenu: "Close menu"
  },
  account: {
    menu: "Account menu for {username}",
    logout: "Log out",
    loggingOut: "Logging out"
  },
  search: {
    label: "Search titles",
    placeholder: "Search in {scope}",
    mobilePlaceholder: "Search",
    all: "All",
    scope: "Search category",
    scopeGroup: "Search category",
    open: "Open title search",
    close: "Close search"
  },
  titles: {
    search: "Search",
    searchResults: "Search results for {query}",
    collage: "Collage",
    settings: "{tab} — Settings",
    replay: "{year} Replay",
    untitledWork: "Details"
  },
  notFound: {
    workTitle: "Title not found",
    pageTitle: "Page not found",
    workBody: "This title was removed or is not in your library.",
    pageBody: "The address may be wrong or the page may have moved.",
    back: "Go back",
    home: "Go home",
    openWork: "View details for {title}"
  }
};
