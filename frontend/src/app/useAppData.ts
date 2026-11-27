import { useMemo } from "react";
import { useIsFetching, useQuery } from "@tanstack/react-query";

import { getAppBootstrap } from "../api/bootstrap";
import { getMe, getPreferences } from "../api/auth";
import { listLibrary } from "../api/library";
import { defaultPreferences } from "../lib/mediaDefinitions";
import { queryKeys } from "../lib/queryKeys";
import type { AppBootstrap } from "../types/bootstrap";
import { buildAppLibraryModel } from "./libraryModel";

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
  // The whole list, for the screens that still find works in it. The app's first request leaves it out and it is read
  // beside the first screen, so that screen does not wait for it, and it is usually there by the time one of those opens.
  const libraryQuery = useQuery({
    queryKey: queryKeys.library.all,
    queryFn: ({ signal }) => listLibrary(signal)
  });
  const preferencesQuery = useQuery({
    queryKey: queryKeys.preferences,
    queryFn: getPreferences,
    initialData: initialData.preferences
  });
  const backgroundFetchCount = useIsFetching({
    predicate: (query) => query.state.fetchStatus === "fetching" && query.state.dataUpdatedAt > 0
  });
  const libraryModel = useMemo(
    () => buildAppLibraryModel(libraryQuery.data ?? []),
    [libraryQuery.data]
  );

  return {
    backgroundFetchCount,
    libraryModel,
    libraryQuery,
    preferences: preferencesQuery.data ?? defaultPreferences,
    preferencesQuery,
    user: userQuery.data
  };
}
