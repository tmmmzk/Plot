import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import App from "./app/App";
import { LoadingSpinner } from "./components/ui";
import { ApiError } from "./api";
import { removeLegacyImageCacheWorker } from "./lib/cache";
import { installAuthSessionSync } from "./lib/authSession";
import { ToastProvider } from "./components/feedback/Toast";
import "pretendard-jp/dist/web/variable/pretendardvariable-jp-dynamic-subset.css";
import "./styles.css";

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
const sharedListMatch = window.location.pathname.match(/^\/shared\/lists\/([^/]+)\/?$/);
const SharedListScreen = React.lazy(() => import("./features/lists/SharedListScreen"));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        {sharedListMatch ? (
          <React.Suspense
            fallback={
              <div className="screenCodeLoading">
                <LoadingSpinner label="리스트를 불러오는 중입니다" />
              </div>
            }
          >
            <SharedListScreen token={sharedListMatch[1]} />
          </React.Suspense>
        ) : <App />}
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>
);
