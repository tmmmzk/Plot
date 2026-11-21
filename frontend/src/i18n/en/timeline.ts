import type { Messages } from "../ko";

export const timeline: Messages["timeline"] = {
  heatmap: {
    title: "Activity",
    activeDays: "{days} active days",
    loading: "Loading activity",
    graphLabel: "Graph showing {count} activities over the past year"
  },
  summary: {
    label: "Activity summary",
    streak: "Streak",
    weekday: "Most active day",
    recentActivity: "Past year"
  },
  units: {
    activity: "activities"
  },
  graph: {
    dayActivity: "{date} · {count} activities",
    dayEmpty: "{date} · No activity",
    less: "Less",
    more: "More"
  },
  screen: {
    title: "Timeline",
    loading: "Loading activity history",
    empty: "No dated activity recorded yet",
    monthLabel: "{label} activity"
  },
  action: {
    openDetail: "{title}, {action}, view details",
    completedWork: "Completed title",
    completedSeason: "Completed {name}",
    episodes: "Watched {season}episodes",
    episodeNumbers: "Watched {season}Episode {numbers}",
    episodeRange: "Watched {season}Episodes {first}–{last}"
  },
  monthSummary: {
    activities: "{count} activities",
    works: "{count} titles",
    episodes: "{count} episodes"
  }
};
