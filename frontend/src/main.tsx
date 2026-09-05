import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import App from "./app/App";
import { ApiError } from "./api";
import { removeLegacyImageCacheWorker } from "./lib/cache";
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

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>
);
