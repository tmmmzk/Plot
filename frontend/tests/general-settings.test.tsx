import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { updatePreferences } from "../src/api/auth";
import { ToastProvider } from "../src/components/feedback/Toast";
import { GeneralSettings } from "../src/features/settings/GeneralSettings";
import { ko } from "../src/i18n/ko";
import { defaultPreferences } from "../src/lib/mediaDefinitions";
import { queryKeys } from "../src/lib/queryKeys";

vi.mock("../src/api/auth");

function renderSettings() {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  render(<QueryClientProvider client={queryClient}><ToastProvider><GeneralSettings preferences={defaultPreferences} /></ToastProvider></QueryClientProvider>);
  return invalidate;
}

const invalidatedKeys = (invalidate: ReturnType<typeof renderSettings>) => invalidate.mock.calls.map(([filters]) => filters?.queryKey);

describe("일반 설정 저장", () => {
  test("지역 변경 → 제목 정렬이 바뀌는 라이브러리와 리스트를 다시 읽음", async () => {
    vi.mocked(updatePreferences).mockImplementation(async (patch) => ({ ...defaultPreferences, ...patch }));
    const invalidate = renderSettings();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: ko.settings.general.locale }), "en-US");
    await waitFor(() => expect(invalidatedKeys(invalidate)).toEqual([queryKeys.library.root, queryKeys.lists.all, queryKeys.lists.detailRoot]));
  });

  test("테마 변경 → 라이브러리와 리스트는 그대로", async () => {
    vi.mocked(updatePreferences).mockImplementation(async (patch) => ({ ...defaultPreferences, ...patch }));
    const invalidate = renderSettings();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: ko.settings.general.theme }), "dark");
    await waitFor(() => expect(updatePreferences).toHaveBeenCalledWith({ theme: "dark" }, expect.anything()));
    expect(invalidate).not.toHaveBeenCalled();
  });
});

test("저장 중 → 모든 설정이 막히고, 끝나면 풀림", async () => {
  let answer: (value: typeof defaultPreferences) => void = () => {};
  vi.mocked(updatePreferences).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  renderSettings();
  const switches = () => screen.getAllByRole("switch");
  const selects = () => screen.getAllByRole("combobox");

  await userEvent.click(screen.getByRole("switch", { name: ko.settings.general.setStarted }));

  for (const control of [...switches(), ...selects()]) expect(control).toBeDisabled();
  answer({ ...defaultPreferences, set_started_on_progress: false });
  await waitFor(() => { for (const control of [...switches(), ...selects()]) expect(control).toBeEnabled(); });
});
