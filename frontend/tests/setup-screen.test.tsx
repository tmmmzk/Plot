import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { getPreferences, importUserData, updatePreferences } from "../src/api/auth";
import { SetupScreen } from "../src/features/setup/SetupScreen";
import { ko } from "../src/i18n/ko";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { useTheme } from "../src/lib/theme";
import type { UserPreferences } from "../src/types/preferences";

vi.mock("../src/api/auth");
vi.mock("../src/lib/theme", () => ({ useTheme: vi.fn() }));
// Provider settings are their own screen; setup only places them.
vi.mock("../src/features/settings/ProviderSettings", () => ({ ProviderSettings: () => <p>제공자 설정</p> }));

const preferences: UserPreferences = { ...defaultPreferences, setup_completed: false, theme: "system" };
const onFinish = vi.fn();

beforeEach(() => {
  onFinish.mockReset();
  window.scrollTo = () => {};
  vi.mocked(getPreferences).mockResolvedValue({ ...preferences, theme: "dark" });
  vi.mocked(updatePreferences).mockImplementation(async (patch) => ({ ...preferences, ...patch } as UserPreferences));
  vi.mocked(importUserData).mockResolvedValue({ media_count: 3, tracking_count: 4 } as Awaited<ReturnType<typeof importUserData>>);
});

function start(isStaff = true) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <SetupScreen isStaff={isStaff} onFinish={onFinish} preferences={preferences} />
    </QueryClientProvider>
  );
}
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const next = () => press(ko.setup.next);
const lastSave = () => vi.mocked(updatePreferences).mock.lastCall?.[0];
const chooseBackup = (name: string) => userEvent.upload(document.querySelector<HTMLInputElement>("input[type=file]")!, new File(["{}"], name, { type: "application/json" }));
// From the welcome step through basics and providers to the backup step.
async function toBackup(isStaff = true) {
  start(isStaff);
  await next();
  await next();
  if (isStaff) await next();
  await screen.findByRole("button", { name: ko.setup.previous });
}

describe("처음 설정", () => {
  test("건너뛰기 → 완료만 저장하고 홈으로", async () => {
    start();
    await press(ko.setup.skip);
    await waitFor(() => expect(onFinish).toHaveBeenCalledOnce());
    expect(updatePreferences).toHaveBeenCalledOnce();
    expect(lastSave()).toEqual({ setup_completed: true });
  });

  test("테마 고르기 → 바로 미리보기, 다음 단계에서 저장", async () => {
    start();
    await next();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: new RegExp(ko.setup.theme) }), "dark");
    expect(vi.mocked(useTheme).mock.lastCall?.[0]).toBe("dark");
    await next();
    await waitFor(() => expect(lastSave()).toMatchObject({ theme: "dark" }));
  });

  test("백업 없이 끝까지 → 완료 저장 뒤 시작하기", async () => {
    await toBackup();
    await next();
    await screen.findByRole("button", { name: ko.setup.start });
    expect(lastSave()).toMatchObject({ setup_completed: true });
    expect(onFinish).not.toHaveBeenCalled();
    await press(ko.setup.start);
    expect(onFinish).toHaveBeenCalledOnce();
  });

  test("일반 사용자 → 제공자 단계 없음", async () => {
    await toBackup(false);
    expect(screen.queryByText(ko.setup.titles.providers)).not.toBeInTheDocument();
    await next();
    expect(await screen.findByRole("button", { name: ko.setup.start })).toBeInTheDocument();
  });

  test("완료 저장 실패 → 완료 화면 대신 오류", async () => {
    vi.mocked(updatePreferences).mockImplementation(async (patch) => {
      if (patch.setup_completed) throw new Error("저장 실패");
      return { ...preferences, ...patch } as UserPreferences;
    });
    await toBackup();
    await next();
    expect(await screen.findByText("저장 실패")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ko.setup.start })).not.toBeInTheDocument();
  });
});

describe("백업 불러오기", () => {
  test("파일만 고름 → 불러오기 전엔 다음 꺼짐", async () => {
    await toBackup();
    await chooseBackup("backup.json");
    expect(screen.getByRole("button", { name: ko.setup.next })).toBeDisabled();
  });

  test("불러오기 성공 → 다음으로 완료", async () => {
    await toBackup();
    await chooseBackup("backup.json");
    await press(ko.setup.backup.import);
    await waitFor(() => expect(screen.getByRole("button", { name: ko.setup.next })).toBeEnabled());
    await next();
    await waitFor(() => expect(lastSave()).toMatchObject({ setup_completed: true }));
  });

  test("불러오기 실패 → 오류와 다시 시도, 선택 취소하면 계속", async () => {
    vi.mocked(importUserData).mockRejectedValue(new Error("잘못된 백업"));
    await toBackup();
    await chooseBackup("bad.json");
    await press(ko.setup.backup.import);
    expect(await screen.findByText("잘못된 백업")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ko.setup.next })).toBeDisabled();
    await press(ko.setup.backup.cancelFile);
    expect(screen.getByRole("button", { name: ko.setup.next })).toBeEnabled();
  });
});
