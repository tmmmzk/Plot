import type { Language } from "../i18n";
import type { MediaCategory } from "./media";

export type HomeSectionKey = "in_progress" | "planned" | "recent" | "completed" | "highly_rated" | "movie" | "tv" | "anime" | "manga" | "game" | "book";
export type BuiltinHomeSection = { key: HomeSectionKey; limit: number };
// One of the user's lists, shown read-only as its own works.
export type ListHomeSection = { key: "list"; list_id: number; limit: number };
export type HomeSectionPreference = BuiltinHomeSection | ListHomeSection;
export type UserPreferences = {
  theme: "system" | "light" | "dark";
  setup_completed: boolean;
  search_sources: Partial<Record<MediaCategory, string[]>>;
  date_format: "yyyy-mm-dd" | "yyyy.mm.dd" | "dd/mm/yyyy" | "mm/dd/yyyy";
  time_format: "24h" | "12h";
  week_starts_on: "monday" | "sunday" | "saturday";
  locale: "ko-KR" | "en-US" | "ja-JP";
  language: Language;
  set_finished_on_complete: boolean;
  set_started_on_progress: boolean;
  complete_all_tv_seasons: boolean;
  library_grouping: "status" | "none";
  duplicate_display: "latest" | "all";
  library_sort: "recent" | "title" | "release" | "progress";
  related_link_behavior: "internal" | "external";
  show_voice_actor_info: boolean;
  avatar_data_url: string;
  home_background_url: string;
  home_sections: HomeSectionPreference[];
};
export type UserPreferencesPatch = Partial<UserPreferences>;
