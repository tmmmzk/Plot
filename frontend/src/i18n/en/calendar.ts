import type { Messages } from "../ko";

export const calendar: Messages["calendar"] = {
  event: {
    release: "Release",
    special: "Special {episodes}",
    episodes: "{season}Episode {episodes}"
  },
  release: {
    types: {
      premiere: "프리미어",
      limited: "제한 상영",
      theatrical: "극장 개봉",
      digital: "디지털 공개",
      physical: "패키지 출시",
      tv: "TV 공개"
    },
    byMediaType: {
      movie: "개봉",
      tv: "공개",
      anime: "방영 시작",
      manga: "출간",
      game: "출시",
      book: "출간"
    },
    countries: {
      KR: "한국",
      US: "미국",
      JP: "일본"
    },
    withCountry: "{country} {release}",
    withPlatforms: "{release} · {platforms}",
    withMorePlatforms: "{release} · {platforms} 외"
  },
  screen: {
    refreshed: "Refreshed schedules for {count} titles",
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
    showDay: "View {count} events on {date}",
    schedule: "REL",
    eventCount: "{count} events",
    dayTitle: "Events on {date}",
    emptyDescription: "Airing and release schedules for titles tracked in your library appear here."
  },
  subscription: {
    title: "External calendar subscription",
    rotated: "Regenerated subscription URL",
    deleted: "Deleted subscription URL",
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
    helpBeforeApple: " (‘From URL’), ",
    helpBeforeOutlook: " (‘New Calendar Subscription’), or ",
    helpAfterOutlook: " (‘Subscribe from web’)."
  }
};
