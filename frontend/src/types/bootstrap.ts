import type { User } from "./auth";
import type { LibraryRecord } from "./library";
import type { UserPreferences } from "./preferences";

export type AppBootstrap = { user: User; preferences: UserPreferences; library: LibraryRecord[] };
