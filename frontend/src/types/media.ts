export type MediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book" | "comic" | "boardgame";
export type DiscoverMediaType = Exclude<MediaType, "comic" | "boardgame">;

export type VoiceActorCredit = {
  id: string; name: string; native_name: string; image_url: string; language: string; external_url: string;
};
export type CharacterCredit = {
  provider_id: string; name: string; role: string; image_url: string; voice_actor_id: string;
  voice_actor_name: string; voice_actor_image_url: string; voice_actor_language: string;
  voice_actors?: VoiceActorCredit[];
  credit_id: string; episode_count: number | null;
};
export type CharacterPerson = {
  name: string; native_name: string; image_url: string; description: string; language: string;
  gender: string; birth_date: string; death_date: string; age: string; home_town: string;
  blood_type: string; occupations: string[]; years_active: string; external_url: string;
};
export type CharacterAppearance = {
  provider_id: string; title: string; subtitle: string; media_type: string; role: string;
  image_url: string; release_year: number | null; external_url: string;
};
export type CharacterAlternativeName = { text: string; spoiler: boolean };
export type CharacterDetail = {
  provider_key: string; entity_type: "character" | "cast"; name: string; native_name: string;
  alternative_names: CharacterAlternativeName[]; role: string; image_url: string; description: string;
  gender: string; birth_date: string; age: string; height: string; blood_type: string;
  episode_count: number | null; external_url: string; performer: CharacterPerson | null;
  appearances: CharacterAppearance[];
};

export type MediaMetadata = {
  publication_format?: string; edition_statement?: string; volume_label?: string; series_title?: string;
  edition_title?: string; availability_status?: string; library_category?: string; classification_basis?: string;
  score_scale?: number; description: string; backdrop_url: string; backdrop_focus_x?: number; backdrop_focus_y?: number;
  genres: string[]; media_format: string; media_status: string; source: string; studios: string[];
  average_score: number | null; duration_minutes: number | null; season: string; season_year: number | null;
  characters: CharacterCredit[]; release_date: string; end_date: string; creators: string[]; publishers: string[];
  platforms: string[]; language: string; isbn: string; episode_count: number | null; chapter_count: number | null;
  volume_count: number | null; page_count: number | null; time_to_beat_hastily_hours: number | null;
  time_to_beat_normally_hours: number | null; time_to_beat_completely_hours: number | null;
  time_to_beat_count: number | null; progress_unit: "item" | "episode" | "chapter" | "issue" | "hour" | "page" | "play";
};
export type SearchResult = {
  library_category?: string; classification_basis?: string; provider_key: string; provider_name: string;
  provider_id: string; media_type: MediaType; title: string; subtitle: string; year: number | null;
  poster_url: string; external_url: string; total: number | null; raw: Record<string, unknown>; metadata: MediaMetadata;
};
export type CatalogDetail = { raw: Record<string, unknown>; metadata: MediaMetadata; artwork_point_color: string };
export type SearchProblem = { provider_key: string; provider_name: string; message: string };
export type SearchResponse = { pagination: { page: number; total_pages: number | null; has_next: boolean }; results: SearchResult[]; problems: SearchProblem[] };
export type DiscoverSection = { key: string; title: string; items: SearchResult[] };
export type DiscoverResponse = { media_type: DiscoverMediaType; sections: DiscoverSection[]; problems: SearchProblem[] };
export type RelatedMedia = { id: string; title: string; subtitle: string; relation: string; media_type: string; poster_url: string; external_url: string; release_year: number | null };
