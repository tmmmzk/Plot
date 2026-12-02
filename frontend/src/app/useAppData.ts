import { useIsFetching, useQuery } from "@tanstack/react-query";

import { getAppBootstrap } from "../api/bootstrap";
import { getMe, getPreferences } from "../api/auth";
import { defaultPreferences } from "../lib/mediaDefinitions";
import { queryKeys } from "../lib/queryKeys";
import type { AppBootstrap } from "../types/bootstrap";

export function useAppBootstrap() {
  return useQuery<AppBootstrap | null>({
    queryKey: queryKeys.app.bootstrap,
    queryFn: ({ signal }) => getAppBootstrap(signal)
  });
}

export function useAuthenticatedAppData(initialData: AppBootstrap) {
  const userQuery = useQuery({
    queryKey: queryKeys.app.user,
    queryFn: getMe,
    initialData: initialData.user,
    // Coming back to a tab checks the session, so one that ended shows sign-in before anything is typed.
    refetchOnWindowFocus: true
  });
  const preferencesQuery = useQuery({
    queryKey: queryKeys.preferences,
    queryFn: getPreferences,
    initialData: initialData.preferences
  });
  const backgroundFetchCount = useIsFetching({
    predicate: (query) => query.state.fetchStatus === "fetching" && query.state.dataUpdatedAt > 0
  });

  return {
    backgroundFetchCount,
    preferences: preferencesQuery.data ?? defaultPreferences,
    preferencesQuery,
    user: userQuery.data
  };
}
