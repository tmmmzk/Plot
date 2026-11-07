// Global CSS comes before any component import, so CSS Modules that components import always follow it.
// Pretendard JP has Latin, kana and kanji but no Hangul, so the Korean Pretendard (same Latin design) fills it in.
import "pretendard-jp/dist/web/variable/pretendardvariable-jp-dynamic-subset.css";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import App from "./app/App";
import { LoadingState } from "./components/ui";
import { ApiError } from "./api/client";
import { removeLegacyImageCacheWorker } from "./lib/cache";
import { installAuthSessionSync } from "./lib/authSession";
import { ToastProvider } from "./components/feedback/Toast";
import { publicRouteFromPath } from "./app/routing";
import { t } from "./i18n";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => failureCount < 1 && (!(error instanceof ApiError) || error.status >= 500)
    }
  }
});

removeLegacyImageCacheWorker();
installAuthSessionSync();
const publicRoute = publicRouteFromPath(window.location.pathname);
const SharedListScreen = React.lazy(() => import("./features/lists/SharedListScreen"));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        {publicRoute?.kind === "shared-list" ? (
          <React.Suspense
            fallback={
              <LoadingState label={t("app.loading.list")} screen />
            }
          >
            <SharedListScreen token={publicRoute.token} />
          </React.Suspense>
        ) : <App />}
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>
);
