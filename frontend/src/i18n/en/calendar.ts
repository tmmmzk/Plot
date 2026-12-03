import type { Messages } from "../ko";

export const calendar: Messages["calendar"] = {
  event: {
    release: "Release",
    special: "Special {episodes}",
    episode: "{season}Episode {episodes}",
    episodes: "{season}Episodes {episodes}"
  },
  release: {
    types: {
      premiere: "Premiere",
      limited: "Limited release",
      theatrical: "Theatrical release",
      digital: "Digital release",
      physical: "Physical release",
      tv: "TV release"
    },
    byMediaType: {
      movie: "Release",
      tv: "Release",
      anime: "Premiere",
      manga: "Publication",
      game: "Release",
      book: "Publication"
    },
    countries: {
      KR: "South Korea",
      US: "United States",
      JP: "Japan"
    },
    withCountry: "{release}, {country}",
    withPlatforms: "{release} on {platforms}",
    withMorePlatforms: "{release} on {platforms}, and more"
  },
  screen: {
    refreshed: "Refreshed schedules for {count:title/titles}",
    nothingToRefresh: "No schedules to refresh",
    refreshFailed: "Could not refresh schedules",
    emptyLibrary: "No title schedules to show on the calendar",
    emptyMonth: "No schedules registered for this month",
    syncing: "Syncing schedules",
    refresh: "Refresh schedules",
    syncingShort: "Syncing",
    title: "Calendar",
    previousMonth: "Previous month",
    nextMonth: "Next month",
    view: "Calendar view",
    monthly: "Month",
    list: "List",
    loading: "Loading schedules",
    showDay: "View {count:event/events} on {date}",
    schedule: "REL",
    eventCount: "{count:event/events}",
    dayTitle: "Events on {date}",
    emptyDescription: "Airing and release schedules for titles tracked in your library appear here."
  },
  subscription: {
    title: "External calendar subscription",
    rotated: "Regenerated subscription URL",
    downloaded: "Downloaded calendar file",
    rotate: "Regenerate URL",
    remove: "Delete URL",
    rotateDescription: "The previous URL will expire immediately, and you will need to add the new URL to your calendar app.",
    removeDescription: "Deleting the URL stops your calendar app from receiving updates. Events already imported may remain in your app.",
    loading: "Loading subscription URL",
    copyFailed: "Could not copy URL. Please copy it directly from the field.",
    url: "Subscription URL",
    copied: "Copied subscription URL",
    downloadLabel: "Download {month} .ics",
    download: "Download",
    create: "Create subscription URL",
    helpBeforeGoogle: "Copy the URL and paste it into ",
    helpBeforeApple: " (“From URL”), ",
    helpBeforeOutlook: " (“New Calendar Subscription”), or ",
    helpAfterOutlook: " (“Subscribe from web”)."
  }
};
