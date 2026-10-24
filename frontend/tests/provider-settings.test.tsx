import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { listProviders, updateProvider } from "../src/api/providers";
import { ToastProvider } from "../src/components/feedback/Toast";
import { ProviderSettings } from "../src/features/settings/ProviderSettings";
import { queryKeys } from "../src/lib/queryKeys";
import type { Provider } from "../src/types/providers";
import { mediaItem } from "./factories";

vi.mock("../src/api/providers", async (original) => ({
  ...await original<typeof import("../src/api/providers")>(),
  listProviders: vi.fn(), updateProvider: vi.fn()
}));

// A rating-only provider with its key, switched off.
const ratingProvider: Provider = {
  provider_key: "myanimelist", display_name: "평점 제공처", enabled: false, media_types: ["anime"], settings: {}, credentials_configured: true
};

test("제공처 켬 → 열어 둔 작품 상세도 다시 받음", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(updateProvider).mockResolvedValue({ ...ratingProvider, enabled: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.library.item(1), mediaItem({ id: 1 }));
  render(<QueryClientProvider client={client}><ToastProvider><ProviderSettings /></ToastProvider></QueryClientProvider>);

  await userEvent.click(await screen.findByRole("switch", { name: "평점 제공처 활성화" }));
  await userEvent.click(screen.getByRole("button", { name: "변경 저장" }));

  await waitFor(() => expect(client.getQueryState(queryKeys.library.item(1))?.isInvalidated).toBe(true));
});
