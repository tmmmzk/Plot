export type MediaType = "movie" | "tv" | "anime" | "manga" | "game" | "book";

export type TrackingStatus = "planned" | "in_progress" | "completed" | "paused" | "dropped";

export type CharacterCredit = {
  id: string;
  name: string;
  role: "MAIN" | "SUPPORTING" | "BACKGROUND";
  imageUrl: string;
  voiceActor: string;
};

export type TrackingRecord = {
  id: string;
  status: TrackingStatus;
  progress: number;
  score: number | null;
  startedOn: string | null;
  finishedOn: string | null;
  notes: string;
  updatedAt: string;
};

export type MediaItem = {
  id: string;
  providerKey: string;
  providerName: string;
  title: string;
  originalTitle: string;
  mediaType: MediaType;
  releaseYear: number;
  posterUrl: string;
  backdropUrl: string;
  description: string;
  genres: string[];
  total: number | null;
  progressUnit: "episode" | "page" | "chapter" | "hour";
  format: string;
  releaseStatus: string;
  source: string;
  studio: string;
  season: string;
  durationMinutes: number | null;
  averageScore: number | null;
  characters: CharacterCredit[];
};

export type LibraryState = {
  libraryIds: string[];
  records: Record<string, TrackingRecord[]>;
};

export type AppPreferences = {
  defaultSearchType: MediaType | "";
  motionEnabled: boolean;
};

export type ProviderHealth = "unknown" | "healthy" | "unhealthy" | "disabled";

export type ProviderConfig = {
  key: string;
  name: string;
  enabled: boolean;
  priority: number;
  mediaTypes: MediaType[];
  capabilities: string[];
  settings: Record<string, string>;
  credentialsRequired: boolean;
  credentialsConfigured: boolean;
  health: ProviderHealth;
  healthMessage: string;
  lastCheckedAt: string | null;
};

export type Screen =
  | { kind: "home" }
  | { kind: "category"; mediaType: MediaType }
  | { kind: "search"; query: string; mediaType: MediaType | "" }
  | { kind: "detail"; mediaId: string }
  | { kind: "stats" }
  | { kind: "settings" }
  | { kind: "logout" };
