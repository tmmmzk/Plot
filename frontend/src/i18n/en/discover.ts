import type { Messages } from "../ko";

export const discover: Messages["discover"] = {
  screen: {
    mediaType: "Category to browse",
    empty: "No titles to display in Discover",
    emptyCategory: "{category}: no titles in Discover yet",
    loading: "Loading Discover titles"
  },
  sections: {
    movie: { trending: "Popular movies this week", nowPlaying: "Now in theaters", upcoming: "Coming soon" },
    tv: { trending: "Popular TV this week", onTheAir: "Airing in the next 7 days", popular: "Popular TV" },
    anime: { trending: "Trending anime", airing: "Airing now", upcoming: "Upcoming" },
    manga: { trending: "Trending manga", popular: "Popular manga", new: "New manga from the past year" },
    game: { popular: "Most viewed games", upcoming: "Most anticipated upcoming games", recent: "Released in the last 6 months" },
    book: { realtime: "Real-time bestsellers", bestseller: "Overall bestsellers", new: "Notable new releases" }
  }
};
