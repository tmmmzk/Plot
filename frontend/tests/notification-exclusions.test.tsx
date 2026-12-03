import { t } from "../src/i18n";
import { ko } from "../src/i18n/ko";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import { getLibraryWorksPage } from "../src/api/library";
import {
  excludeNotificationMedia, getNotificationSettings, includeNotificationMedia, listExcludedNotificationMedia, listNotificationChannels
} from "../src/api/notifications";
import { ToastProvider } from "../src/components/feedback/Toast";
import NotificationSettings from "../src/features/settings/NotificationSettings";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import type { ExcludedNotificationMedia } from "../src/types/notifications";
import { libraryRecord } from "./factories";

vi.mock("../src/api/notifications");
vi.mock("../src/api/library", async (original) => ({ ...await original(), getLibraryWorksPage: vi.fn() }));

const titles: Record<number, string> = { 3: "등대지기", 5: "바다 건너", 7: "새벽 열차" };
const work = (id: number) => libraryRecord({ id, item: { id, title: titles[id], source: { provider: "tmdb", id: String(id), url: "" } } });
const excluded = (ids: number[]): ExcludedNotificationMedia[] => ids.map((id) => ({ id, title: titles[id] }));

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><ToastProvider><NotificationSettings language={defaultPreferences.language} /></ToastProvider></QueryClientProvider>);
}

beforeEach(() => {
  vi.mocked(listNotificationChannels).mockResolvedValue([]);
  vi.mocked(getNotificationSettings).mockResolvedValue({ release_enabled: true, lead_minutes: 60, digest_enabled: false, digest_time: "09:00" });
  vi.mocked(listExcludedNotificationMedia).mockReset().mockResolvedValue(excluded([3]));
  vi.mocked(getLibraryWorksPage).mockResolvedValue({ items: [work(3), work(5), work(7)], next_offset: null });
  vi.mocked(excludeNotificationMedia).mockReset();
  vi.mocked(includeNotificationMedia).mockReset();
});

const chip = (title: string) => screen.queryByRole("button", { name: t("common.tokenSelect.remove", { value: title }) });
const pick = (title: string) => screen.getByRole("button", { name: t("settings.notifications.excludeTitle", { title }) });
const closes = () => screen.getAllByRole("button", { name: ko.common.dialogFrame.close });

async function openPicker() {
  await userEvent.click(await screen.findByRole("button", { name: ko.settings.notifications.addWork }));
  await screen.findByRole("button", { name: t("settings.notifications.excludeTitle", { title: "등대지기" }) });
}

test("제외 작품 → 저장된 제목으로 칩", async () => {
  show();
  expect(await screen.findByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) })).toBeInTheDocument();
});

test("작품 추가 → 바로 눌린 상태와 칩으로 그 작품 하나만 보내고, 그동안 다른 작품도 칩도 창 닫기도 됨", async () => {
  let answer = () => {};
  // The server's answer names the work as it now is, so the chip shows that the answer was taken.
  vi.mocked(excludeNotificationMedia).mockImplementation(() => new Promise((resolve) => { answer = () => resolve([...excluded([3]), { id: 5, title: "바다 건너 (개정판)" }]); }));
  show();
  await openPicker();
  expect(pick("등대지기")).toHaveAttribute("aria-pressed", "true");

  await userEvent.click(pick("바다 건너"));
  expect(excludeNotificationMedia).toHaveBeenCalledWith(5);
  expect(pick("바다 건너")).toHaveAttribute("aria-pressed", "true");
  expect(chip("바다 건너")).toBeInTheDocument();
  expect(chip("등대지기")).toBeEnabled();
  expect(pick("새벽 열차")).toBeEnabled();
  for (const close of closes()) expect(close).toBeEnabled();

  answer();
  await waitFor(() => expect(chip("바다 건너 (개정판)")).toBeInTheDocument());
  expect(chip("바다 건너")).toBeNull();
  expect(pick("바다 건너")).toHaveAttribute("aria-pressed", "true");
  expect(pick("새벽 열차")).toBeEnabled();
  for (const close of closes()) expect(close).toBeEnabled();
});

test("제외한 작품 포스터를 다시 누름 → 그 작품 하나만 다시 알리고, 눌림이 풀림", async () => {
  vi.mocked(includeNotificationMedia).mockImplementation(async () => {
    vi.mocked(listExcludedNotificationMedia).mockResolvedValue([]);
    return [];
  });
  show();
  await openPicker();
  await userEvent.click(pick("등대지기"));
  expect(includeNotificationMedia).toHaveBeenCalledWith(3);
  expect(excludeNotificationMedia).not.toHaveBeenCalled();
  await waitFor(() => expect(pick("등대지기")).toHaveAttribute("aria-pressed", "false"));
  expect(chip("등대지기")).toBeNull();
});

test("칩 지움 → 그 작품 하나만 빼고, 다시 받은 목록에서 사라짐", async () => {
  vi.mocked(listExcludedNotificationMedia).mockResolvedValue(excluded([3, 5]));
  vi.mocked(includeNotificationMedia).mockImplementation(async () => {
    vi.mocked(listExcludedNotificationMedia).mockResolvedValue(excluded([5]));
    return excluded([5]);
  });
  show();
  await userEvent.click(await screen.findByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) }));
  expect(includeNotificationMedia).toHaveBeenCalledWith(3);
  await waitFor(() => expect(chip("등대지기")).toBeNull());
  expect(chip("바다 건너")).toBeInTheDocument();
});

test("저장 실패 → 칩과 눌림이 원래대로", async () => {
  vi.mocked(excludeNotificationMedia).mockRejectedValue(new Error("저장 실패"));
  show();
  await openPicker();
  await userEvent.click(pick("바다 건너"));
  await waitFor(() => expect(listExcludedNotificationMedia).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(pick("바다 건너")).toHaveAttribute("aria-pressed", "false"));
  expect(chip("바다 건너")).toBeNull();
});

test("저장도 다시 받기도 실패 → 창은 그대로, 창 안에 오류와 다시 시도, 다시 받으면 오류가 사라짐", async () => {
  vi.mocked(listExcludedNotificationMedia).mockResolvedValueOnce(excluded([3])).mockRejectedValueOnce(new Error("서버 응답 없음"));
  vi.mocked(excludeNotificationMedia).mockRejectedValue(new Error("저장 실패"));
  show();
  await openPicker();
  await userEvent.click(pick("바다 건너"));

  // The dialog shows the failed read and its retry too, as the screen behind it cannot be used.
  const dialog = within(screen.getByRole("dialog"));
  const retry = await dialog.findByRole("button", { name: ko.app.retry });
  expect(dialog.getByText("서버 응답 없음")).toBeInTheDocument();
  expect(pick("바다 건너")).toBeEnabled();
  expect(chip("등대지기")).toBeInTheDocument();

  await userEvent.click(retry);
  await waitFor(() => expect(screen.queryByText("서버 응답 없음")).toBeNull());
});

test("제외 작품을 처음부터 못 받음 → 오류와 다시 시도, 다시 받으면 칩", async () => {
  vi.mocked(listExcludedNotificationMedia).mockRejectedValueOnce(new Error("서버 응답 없음"));
  show();
  await userEvent.click(await screen.findByRole("button", { name: ko.app.retry }));
  expect(await screen.findByRole("button", { name: t("common.tokenSelect.remove", { value: "등대지기" }) })).toBeInTheDocument();
  expect(screen.queryByText("서버 응답 없음")).toBeNull();
});

test("제외 작품 없음 → 없다는 안내", async () => {
  vi.mocked(listExcludedNotificationMedia).mockResolvedValue([]);
  show();
  expect(await screen.findByText(ko.settings.notifications.noExcluded)).toBeInTheDocument();
});
