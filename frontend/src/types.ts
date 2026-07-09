export type User = {
  id: number;
  username: string;
  email: string;
  is_staff: boolean;
  is_superuser: boolean;
};

export type Provider = {
  provider_key: string;
  display_name: string;
  enabled: boolean;
  priority: number;
  media_types: string[];
  capabilities: string[];
  settings: Record<string, unknown>;
  credentials_configured: boolean;
  last_health_status: "unknown" | "healthy" | "unhealthy" | "disabled";
  last_health_message: string;
  last_health_checked_at: string | null;
};

export type ProviderPatch = {
  enabled?: boolean;
  priority?: number;
  settings?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  clear_credentials?: boolean;
};

export type MediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book" | "comic" | "boardgame";

export type SearchResult = {
  provider_key: string;
  provider_name: string;
  provider_id: string;
  media_type: MediaType;
  title: string;
  subtitle: string;
  year: number | null;
  poster_url: string;
  external_url: string;
  total: number | null;
  raw: Record<string, unknown>;
};

export type SearchProblem = {
  provider_key: string;
  provider_name: string;
  message: string;
};

export type SearchResponse = {
  results: SearchResult[];
  problems: SearchProblem[];
};

export type CharacterCredit = {
  name: string;
  role: string;
  image_url: string;
  voice_actor_name: string;
  voice_actor_image_url: string;
};

export type LibraryItem = {
  id: number;
  media_id: number;
  title: string;
  original_title: string;
  media_type: string;
  status: string;
  progress: number;
  total: number | null;
  score: number | null;
  repeats: number;
  started_on: string | null;
  finished_on: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
  release_year: number | null;
  poster_url: string;
  external_url: string;
  provider: string;
  provider_id: string;
  description: string;
  backdrop_url: string;
  genres: string[];
  media_format: string;
  media_status: string;
  source: string;
  studios: string[];
  average_score: number | null;
  duration_minutes: number | null;
  season: string;
  season_year: number | null;
  characters: CharacterCredit[];
};

export type TrackingFields = {
  status: string;
  progress: number;
  total: number | null;
  score: number | null;
  repeats: number;
  started_on: string | null;
  finished_on: string | null;
  notes: string;
};

export type AddLibraryPayload = SearchResult & TrackingFields;

export type TrackingPatch = Partial<TrackingFields>;
