import { ko } from "../src/i18n/ko";
import { t } from "../src/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { getCatalogSettings, listProviders, updateCatalogSettings, updateProvider } from "../src/api/providers";
import { ToastProvider } from "../src/components/feedback/Toast";
import { ProviderSettings } from "../src/features/settings/ProviderSettings";
import { queryKeys } from "../src/lib/queryKeys";
import type { CatalogSettings, Provider } from "../src/types/providers";
import { mediaItem } from "./factories";

vi.mock("../src/api/providers", async (original) => ({
  ...await original<typeof import("../src/api/providers")>(),
  getSearchSourceOptions: vi.fn(async () => []), listProviders: vi.fn(), updateProvider: vi.fn(),
  getCatalogSettings: vi.fn(async () => koreanCatalog), updateCatalogSettings: vi.fn()
}));

const koreanCatalog: CatalogSettings = { metadata_language: "ko", metadata_country: "KR" };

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

test("저장 중 → 스위치는 누른 값, 실패 → 저장된 값으로 돌아가고 오류 알림", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  let refuse: (error: Error) => void = () => {};
  vi.mocked(updateProvider).mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
  const client = renderProviders();

  await userEvent.click(await ratingSwitch());

  expect(await ratingSwitch()).toBeChecked();
  expect(await ratingSwitch()).toBeDisabled();
  expect(client.getQueryData<Provider[]>(queryKeys.providers.all)?.[0].enabled).toBe(false);
  refuse(new Error("저장 실패"));
  expect(await screen.findByText("저장 실패")).toBeInTheDocument();
  await waitFor(async () => expect(await ratingSwitch()).not.toBeChecked());
});

// Settles the promise chains a resolved read or save starts.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("저장 전에 출발한 제공처 목록 읽기 → 저장 결과를 덮지 않음", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(updateProvider).mockResolvedValue({ ...ratingProvider, enabled: true });
  const client = renderProviders();
  await ratingSwitch();
  let answerOldRead: (providers: Provider[]) => void = () => {};
  // The read on its way answers with the list from before the save; any read after it gets the saved list.
  vi.mocked(listProviders)
    .mockReturnValueOnce(new Promise((resolve) => { answerOldRead = resolve; }))
    .mockResolvedValue([{ ...ratingProvider, enabled: true }]);
  void client.refetchQueries({ queryKey: queryKeys.providers.all });

  await userEvent.click(await ratingSwitch());
  await waitFor(() => expect(client.getQueryData<Provider[]>(queryKeys.providers.all)?.[0].enabled).toBe(true));
  answerOldRead([ratingProvider]);
  await settle();

  expect(client.getQueryData<Provider[]>(queryKeys.providers.all)?.[0].enabled).toBe(true);
  expect(await ratingSwitch()).toBeChecked();
});

test("저장 전에 출발한 카탈로그 설정 읽기 → 저장 결과를 덮지 않음", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(updateCatalogSettings).mockResolvedValue({ ...koreanCatalog, metadata_language: "en" });
  const client = renderProviders();
  const language = () => screen.findByRole("combobox", { name: t("settings.general.language") });
  await waitFor(async () => expect(await language()).toBeEnabled());
  let answerOldRead: (settings: CatalogSettings) => void = () => {};
  // The read on its way answers with the settings from before the save; any read after it gets the saved ones.
  vi.mocked(getCatalogSettings)
    .mockReturnValueOnce(new Promise((resolve) => { answerOldRead = resolve; }))
    .mockResolvedValue({ ...koreanCatalog, metadata_language: "en" });
  void client.refetchQueries({ queryKey: queryKeys.providers.catalogSettings });

  await userEvent.selectOptions(await language(), "en");
  await waitFor(() => expect(client.getQueryData<CatalogSettings>(queryKeys.providers.catalogSettings)?.metadata_language).toBe("en"));
  answerOldRead(koreanCatalog);
  await settle();

  expect(client.getQueryData<CatalogSettings>(queryKeys.providers.catalogSettings)?.metadata_language).toBe("en");
  expect(await language()).toHaveValue("en");
});

test("저장 전에 출발한 둘러보기 첫 읽기 → 옛 결과로 남지 않음", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(updateProvider).mockResolvedValue({ ...ratingProvider, enabled: true });
  const client = renderProviders();
  await ratingSwitch();
  let answerOldRead: (results: unknown) => void = () => {};
  void client.prefetchQuery({ queryKey: queryKeys.discover("anime"), queryFn: () => new Promise((resolve) => { answerOldRead = resolve; }) });

  await userEvent.click(await ratingSwitch());
  await waitFor(() => expect(client.getQueryData<Provider[]>(queryKeys.providers.all)?.[0].enabled).toBe(true));
  answerOldRead({ results: "제공처를 바꾸기 전" });
  await settle();

  expect(client.getQueryData(queryKeys.discover("anime"))).toBeUndefined();
});

test("카탈로그 설정 읽기 실패 → 오류와 다시 시도, 다시 읽으면 선택칸 열림", async () => {
  vi.mocked(listProviders).mockResolvedValue([ratingProvider]);
  vi.mocked(getCatalogSettings).mockRejectedValueOnce(new Error("카탈로그 설정을 불러오지 못했습니다"));
  renderProviders();
  expect(await screen.findByText("카탈로그 설정을 불러오지 못했습니다")).toBeInTheDocument();
  const language = screen.getByRole("combobox", { name: t("settings.general.language") });
  expect(language).toBeDisabled();

  await userEvent.click(screen.getByRole("button", { name: t("app.retry") }));

  await waitFor(() => expect(language).toBeEnabled());
  expect(screen.queryByText("카탈로그 설정을 불러오지 못했습니다")).toBeNull();
});

test("제공처 저장 중 다시 시도 → 늦게 온 옛 목록이 저장 결과를 덮지 않음", async () => {
  // Left unset until the retry's read starts, so a retry that never reads fails the test rather than passing it.
  let answerOldRead!: (providers: Provider[]) => void;
  vi.mocked(listProviders)
    .mockRejectedValueOnce(new Error("제공처 서버 응답 없음"))
    .mockReturnValueOnce(new Promise((resolve) => { answerOldRead = resolve; }))
    .mockResolvedValue([{ ...ratingProvider, enabled: true }]);
  let answerSave!: (provider: Provider) => void;
  vi.mocked(updateProvider).mockReturnValue(new Promise((resolve) => { answerSave = resolve; }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.providers.all, [ratingProvider]);
  renderProviders(client);
  const retry = await screen.findByRole("button", { name: t("app.retry") });

  // The read starts after the save has left, so cancelling when the save starts would miss it.
  await userEvent.click(await ratingSwitch());
  await userEvent.click(retry);
  answerSave({ ...ratingProvider, enabled: true });
  await waitFor(() => expect(client.getQueryData<Provider[]>(queryKeys.providers.all)?.[0].enabled).toBe(true));
  answerOldRead([ratingProvider]);
  await settle();

  expect(client.getQueryData<Provider[]>(queryKeys.providers.all)?.[0].enabled).toBe(true);
  expect(await ratingSwitch()).toBeChecked();
});
