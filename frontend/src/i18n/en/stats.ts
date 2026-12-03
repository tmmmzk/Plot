import type { Messages } from "../ko";

export const stats: Messages["stats"] = {
  recordingHours: {
    peakLabel: "Most active hour: {peak}:00, {days:day/days}",
    hour: "{hour}:00",
    lead: "Mostly logged around {hour}"
  },
  replay: {
    loadFailed: "Could not load {year} Replay",
    year: "Year",
    yearOption: "{year}",
    loading: "Loading Replay"
  },
  summary: {
    estimatedTime: "Estimated time",
    label: "Stats summary",
    completed: "Completed titles"
  },
  hero: {
    summary: "{year} summary",
    completed: "Completed",
    activeDays: "Active days",
    estimatedTime: "Estimated time",
    completedWithTime: "Finished {count:title/titles} and spent {text} {unit}",
    completedSentence: "Finished {count:title/titles}",
    activeSentence: "Logged activity on {days:day/days}",
    emptyThisYear: "Nothing logged this year yet",
    empty: "Nothing logged"
  },
  units: {
    work: " title/ titles",
    chapter: "ch",
    yearsApart: " yr gap"
  },
  topWorks: {
    title: "Titles of the year",
    activity: "{count:activity/activities}"
  },
  months: {
    title: "Through the year",
    busiest: "Most active in {month}",
    busiestDay: " · Busiest day: {date} ({count})",
    activityDetail: "{count:activity/activities}{busiestDay}",
    activityLabel: "{name}: {count:activity/activities}",
    counts: "{activities:activity/activities}, {works:title/titles}",
    episodes: "{count:episode/episodes}",
    first: "First title · {date}",
    last: "Last title · {date}",
    binge: "Biggest binge · {date}",
    bingeEpisodes: "{count:episode/episodes} in a day"
  },
  records: {
    title: "Year in records",
    moreTitles: " +{count} more",
    quickest: "Fastest finish",
    longest: "Longest journey",
    wait: "Longest wait to start",
    improved: "Better on a revisit",
    reconsidered: "Second thoughts",
    game: "Most played game",
    rewatched: "Revisited titles",
    dropped: "Dropped along the way",
    mostTime: "Most time spent",
    reunion: "Longest time between visits",
    firstYear: "First in {firstYear}"
  },
  versus: {
    title: "You vs. everyone",
    perfect: "{count:title/titles} rated 10",
    more: "+{count} more",
    generous: "Rated {gap} pts higher than average",
    harsh: "Rated {gap} pts lower than average",
    same: "Rated right in line with the average",
    me: "Me",
    providerAverage: "Provider average",
    scoreLabel: "Me {me}, everyone {all}",
    scoreTitle: "Me {me}, all {all}"
  },
  eras: {
    title: "Time travel",
    averageAge: "Watched titles released {age:year/years} ago on average",
    workTime: "Release eras",
    newWorks: "{fresh:new release/new releases} from {year}",
    noNewWorks: "No {year} releases",
    splitLabel: "{fresh} new, {old} older",
    newCount: "New {count}",
    oldCount: "Older {count}",
    oldest: "Oldest title",
    releaseYear: "Released in {year}",
    quickest: "Fastest to catch a new release",
    quickestDays: "Started {days:day/days} after release",
    quickestToday: "Started on release day",
    animeSeasons: "{year} seasonal anime"
  },
  taste: {
    workCount: "{count:title/titles}",
    comparison: "{count} this year, {previous} last year",
    studio: "Studios",
    creator: "Creators & authors",
    title: "Taste",
    firsts: "New discoveries this year",
    pointChange: "{value}pp"
  },
  numbers: {
    total: "{count:activity/activities}",
    streak: "{streak}-day longest streak",
    weekday: "Most active on {weekday}",
    recorded: "Logged {total}",
    busiestWeekday: "Most on {weekday}",
    title: "Year in numbers",
    graphLabel: "Graph showing {count:activity/activities} in {year}"
  },
  closing: {
    title: "The story continues",
    going: "Still in progress with {count:title/titles}",
    lists: "Created {count:list/lists}",
    more: "+{count} more"
  },
  charts: {
    mediaRatio: "Category share",
    progress: "Status breakdown",
    mediaType: "Category",
    scores: "Score distribution",
    empty: "No data to display"
  },
  ranking: {
    title: "Highest rated titles",
    category: "Category",
    allCategories: "All categories",
    showAll: "View {count:highest rated title/highest rated titles}",
    more: "Show more",
    empty: "No scored titles yet",
    emptyCategory: "No scored titles in this category",
    loading: "Loading highest rated titles"
  },
  screen: {
    title: "Stats",
    replayHint: "Look back on your year",
    loading: "Loading stats",
    chartsLoading: "Loading stats charts"
  },
  progress: {
    movie: "Movies watched",
    episode: "Episodes watched",
    chapter: "Chapters read",
    page: "Pages read",
    hour: "Hours played"
  },
  hour: {
    midnight: "12 AM",
    dawn: "{hour} AM",
    morning: "{hour} AM",
    noon: "12 PM",
    afternoon: "{hour} PM",
    night: "{hour} PM"
  },
  category: {
    firstChanged: "Enjoyed {name} more than {previous} this year",
    started: "Started exploring {name} this year",
    grew: "Turned to {name} more often than last year",
    stillMostly: "{name} was still the main pick this year",
    stillFirst: "{name} stayed #1 from last year",
    similar: "A similar mix to last year",
    mostly: "Mostly spent time with {name} this year",
    first: "{name} topped the list this year",
    spread: "Enjoyed a balanced mix of categories"
  },
  difference: {
    same: "Same as last year",
    changed: "{sign}{change} vs. last year"
  }
};
