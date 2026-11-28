import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { getLibraryWorksPage, listLibrary } from "../src/api/library";
import { excludeNotificationMedia, getNotificationSettings, includeNotificationMedia, listNotificationChannels, updateNotificationSettings } from "../src/api/notifications";
import { ToastProvider } from "../src/components/feedback/Toast";
import NotificationSettings from "../src/features/settings/NotificationSettings";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { NotificationSettings as Settings } from "../src/types/notifications";
import { libraryRecord } from "./factories";

vi.mock("../src/api/notifications");
vi.mock("../src/api/library", async (original) => ({ ...await original(), getLibraryWorksPage: vi.fn(), listLibrary: vi.fn() }));

const titles: Record<number, string> = { 3: "등대지기", 5: "바다 건너", 7: "새벽 열차" };
const work = (id: number) => libraryRecord({ id, item: { id, title: titles[id], source: { provider: "tmdb", id: String(id), url: "" } } });
// What the server keeps: the excluded works with their titles.
const saved = (ids: number[]): Settings => ({
  release_enabled: true, lead_minutes: 60, digest_enabled: false, digest_time: "09:00", excluded_media: ids.map((id) => ({ id, title: titles[id] }))
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><ToastProvider><NotificationSettings locale={defaultPreferences.locale} /></ToastProvider></QueryClientProvider>);
}

beforeEach(() => {
  vi.mocked(listNotificationChannels).mockResolvedValue([]);
  vi.mocked(getNotificationSettings).mockReset().mockResolvedValue(saved([3]));
  vi.mocked(getLibraryWorksPage).mockResolvedValue({ items: [work(3), work(5), work(7)], next_offset: null });
  vi.mocked(excludeNotificationMedia).mockReset();
  vi.mocked(includeNotificationMedia).mockReset();
  vi.mocked(listLibrary).mockReset();
});

const chip = (title: string) => screen.queryByRole("button", { name: t("common.tokenSelect.remove", { value: title }) });
const pick = (title: string) => screen.getByRole("button", { name: t("settings.notifications.excludeTitle", { title }) });
const closes = () => screen.getAllByRole("button", { name: ko.common.dialogFrame.close });

async function openPicker() {
  await userEvent.click(await screen.findByRole("button", { name: ko.settings.notifications.addWork }));
  await screen.findByRole("button", { name: t("settings.notifications.alreadyExcluded", { title: "등대지기" }) });
}

test("제외 작품 → 저장된 제목으로 칩, 라이브러리 전체 목록은 안 받음", async () => {
  show();
  expect(await screen.findByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) })).toBeInTheDocument();
  expect(listLibrary).not.toHaveBeenCalled();
});

test("작품 추가 → 그 작품 하나만 보내고, 저장되면 칩, 저장 중엔 다른 작품도 창 닫기도 못 함", async () => {
  let answer = () => {};
  vi.mocked(excludeNotificationMedia).mockImplementation(() => new Promise((resolve) => { answer = () => resolve(saved([3, 5])); }));
  show();
  await openPicker();
  expect(screen.getByRole("button", { name: t("settings.notifications.alreadyExcluded", { title: "등대지기" }) })).toBeDisabled();

  await userEvent.click(pick("바다 건너"));
  expect(excludeNotificationMedia).toHaveBeenCalledWith(5);
  expect(pick("새벽 열차")).toBeDisabled();
  for (const close of closes()) expect(close).toBeDisabled();
  expect(chip("바다 건너")).toBeNull();

  answer();
  await waitFor(() => expect(chip("바다 건너")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: t("settings.notifications.alreadyExcluded", { title: "바다 건너" }) })).toBeDisabled();
  expect(pick("새벽 열차")).toBeEnabled();
  for (const close of closes()) expect(close).toBeEnabled();
});

test("저장도 다시 받기도 실패 → 창은 그대로, 오류와 다시 시도, 다시 받으면 오류가 사라짐", async () => {
  vi.mocked(getNotificationSettings).mockResolvedValueOnce(saved([3])).mockRejectedValueOnce(new Error("서버 응답 없음"));
  vi.mocked(excludeNotificationMedia).mockRejectedValue(new Error("저장 실패"));
  show();
  await openPicker();
  await userEvent.click(pick("바다 건너"));

  // The dialog shows the failed read and its retry too, as the screen behind it cannot be used.
  const dialog = within(screen.getByRole("dialog"));
  const retry = await dialog.findByRole("button", { name: ko.app.retry });
  expect(dialog.getByText("서버 응답 없음")).toBeInTheDocument();
  expect(dialog.getByRole("textbox", { name: ko.lists.items.searchLibrary })).toBeInTheDocument();
  expect(pick("바다 건너")).toBeEnabled();
  expect(chip("등대지기")).toBeInTheDocument();

  await userEvent.click(retry);
  await waitFor(() => expect(screen.queryByText("서버 응답 없음")).toBeNull());
});

test("설정을 처음부터 못 받음 → 오류와 다시 시도만, 다시 받으면 제외 작품", async () => {
  vi.mocked(getNotificationSettings).mockRejectedValueOnce(new Error("서버 응답 없음"));
  show();
  await userEvent.click(await screen.findByRole("button", { name: ko.app.retry }));
  expect(await screen.findByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) })).toBeInTheDocument();
  expect(screen.queryByText("서버 응답 없음")).toBeNull();
});

test("칩 지움 → 그 작품 하나만 빼고 바로 사라짐", async () => {
  vi.mocked(getNotificationSettings).mockResolvedValue(saved([3, 5]));
  vi.mocked(includeNotificationMedia).mockImplementation(() => new Promise(() => {}));
  show();
  await userEvent.click(await screen.findByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) }));
  expect(includeNotificationMedia).toHaveBeenCalledWith(3);
  expect(chip("등대지기")).toBeNull();
  expect(chip("바다 건너")).toBeInTheDocument();
});

test("설정 저장 응답이 늦게 옴 → 그사이 지운 칩은 되살아나지 않음", async () => {
  vi.mocked(getNotificationSettings).mockResolvedValue(saved([3, 5]));
  let answer = () => {};
  // The server answers the switch with the list as it was before the chip was taken off.
  vi.mocked(updateNotificationSettings).mockImplementation((patch) => new Promise((resolve) => { answer = () => resolve({ ...saved([3, 5]), ...patch }); }));
  vi.mocked(includeNotificationMedia).mockResolvedValue(saved([5]));
  show();
  await userEvent.click(await screen.findByRole("switch", { name: ko.settings.notifications.digestEnabled }));
  await userEvent.click(screen.getByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) }));
  await waitFor(() => expect(includeNotificationMedia).toHaveBeenCalledWith(3));

  await act(async () => {
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(screen.getByRole("switch", { name: ko.settings.notifications.digestEnabled })).toBeChecked();
  expect(chip("등대지기")).toBeNull();
  expect(chip("바다 건너")).toBeInTheDocument();
});

test("제외 작품 없음 → 없다는 안내", async () => {
  vi.mocked(getNotificationSettings).mockResolvedValue(saved([]));
  show();
  expect(await screen.findByText(ko.settings.notifications.noExcluded)).toBeInTheDocument();
});
