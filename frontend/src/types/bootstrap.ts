import type { User } from "./auth";
import type { LibrarySummary } from "./library";
import type { UserPreferences } from "./preferences";

export type AppBootstrap = { user: User; preferences: UserPreferences; library: LibrarySummary[] };
