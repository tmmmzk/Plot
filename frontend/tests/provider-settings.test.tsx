import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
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
  getSearchSourceOptions: vi.fn(async () => []), listProviders: vi.fn(), updateProvider: vi.fn()
}));

// A rating-only provider with its key, switched off.
const ratingProvider: Provider = {
  provider_key: "myanimelist", display_name: "평점 제공처", enabled: false, media_types: ["anime"], settings: {}, credentials_configured: true
};

test("제공처 스위치 켬 → 바로 저장하고 열어 둔 작품 상세도 다시 받음", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(updateProvider).mockResolvedValue({ ...ratingProvider, enabled: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.library.item(1), mediaItem({ id: 1 }));
  render(<QueryClientProvider client={client}><ToastProvider><ProviderSettings /></ToastProvider></QueryClientProvider>);

  await userEvent.click(await screen.findByRole("switch", { name: t("settings.providers.enabledLabel", { provider: ko.media.providers.myanimelist }) }));

  await waitFor(() => expect(client.getQueryState(queryKeys.library.item(1))?.isInvalidated).toBe(true));
});

const ratingSwitch = () => screen.findByRole("switch", { name: t("settings.providers.enabledLabel", { provider: ko.media.providers.myanimelist }) });

function renderProviders(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(<QueryClientProvider client={client}><ToastProvider><ProviderSettings /></ToastProvider></QueryClientProvider>);
  return client;
}

test("제공처 스위치 켬 → 둘러보기 결과도 다시 읽음", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(updateProvider).mockResolvedValue({ ...ratingProvider, enabled: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.discover("anime"), []);
  renderProviders(client);

  await userEvent.click(await ratingSwitch());

  await waitFor(() => expect(client.getQueryState(queryKeys.discover("anime"))?.isInvalidated).toBe(true));
});
