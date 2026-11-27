import type { User } from "./auth";
import type { UserPreferences } from "./preferences";

export type AppBootstrap = { user: User; preferences: UserPreferences };
