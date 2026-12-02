import { t } from "../src/i18n";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";

import { createNotificationChannel, deleteNotificationChannel, getNotificationSettings, listNotificationChannels, testNotificationChannel, updateNotificationChannel, updateNotificationSettings } from "../src/api/notifications";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { ko } from "../src/i18n/ko";
import { NotificationChannelDialog } from "../src/features/settings/NotificationChannelDialog";
import { addressConfigKeys, channelDraftIsComplete, channelDraftTouched, channelEditDraft, channelEditIsComplete, channelEditPayload, channelPayload, droppedSecretKeys, emptyChannelDraft, keptSecretKeys, providerConnectionConfigurations, providerOptions } from "../src/features/settings/notificationConfig";
import { useNotificationSettings } from "../src/features/settings/useNotificationSettings";
import { queryKeys } from "../src/lib/queryKeys";
import type { NotificationChannel, NotificationSettings } from "../src/types/notifications";

vi.mock("../src/api/notifications");

const channel: NotificationChannel = {
  id: 1, name: "알림", provider: "discord", provider_label: "Discord", enabled: true, destination_label: "Discord", config: {}, stored_secrets: ["webhook_url"],
  last_tested_at: null, last_test_success: null, last_error: "", created_at: "", updated_at: ""
};
const settings: NotificationSettings = { release_enabled: true, lead_minutes: 60, digest_enabled: false, digest_time: "09:00" };

describe("서버 알림 정의와 일치", () => {
  // Read from the backend source when the test runs; the frontend image is built without it.
  // Whole paths, so the CI check that lists the backend files frontend tests read can find them.
  const read = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");
  const models = read("../../backend/apps/notifications/models.py");
  const choices = models.slice(models.indexOf("class Provider("), models.indexOf("\n\n    user ="));
  const serverProviders = Object.fromEntries([...choices.matchAll(/^\s{8}([A-Z_]+) = "([^"]+)",/gm)].map((match) => [match[1], match[2]]));
  const clientProviders = providerOptions.map(([provider]) => provider).sort();
  const configSource = read("../../backend/apps/notifications/config.py");
  const keyTable = configSource.slice(configSource.indexOf("CHANNEL_CONFIG_KEYS"), configSource.indexOf("\n}\n", configSource.indexOf("CHANNEL_CONFIG_KEYS")));
  const serverKeys: Record<string, string[]> = Object.fromEntries([...keyTable.matchAll(/^\s{4}Provider\.([A-Z_]+): \(([^)]*)\),$/gm)]
    .map((match) => [serverProviders[match[1]], [...match[2].matchAll(/"([^"]+)"/g)].map((key) => key[1]).sort()]));

  test("알림 수단 목록 → 서버와 같음", () => {
    expect(clientProviders).toEqual(Object.values(serverProviders).sort());
    expect(Object.keys(serverKeys).sort()).toEqual(clientProviders);
  });

  test("주소로 보는 칸 → 서버와 같음", () => {
    const serverAddressKeys = configSource.match(/^ADDRESS_CONFIG_KEYS = \(([^)]*)\)$/m)?.[1] ?? "";
    expect([...serverAddressKeys.matchAll(/"([^"]+)"/g)].map((key) => key[1])).toEqual(addressConfigKeys);
  });

  test.each(clientProviders)("%s 입력칸 → 서버 연결 키와 같음", (provider) => {
    expect(providerConnectionConfigurations[provider].rows.flat().map((field) => field.key).sort()).toEqual(serverKeys[provider]);
  });
});

describe("알림 수단 입력", () => {
  test("입력 → 서버 연결 키 그대로, 이름은 수단 이름, 값은 앞뒤 공백 정리", () => {
    const draft = { ...emptyChannelDraft("telegram"), bot_token: "test-token", chat_id: " -100123 " };
    expect(channelDraftIsComplete("telegram", draft)).toBe(true);
    expect(channelPayload(t, "telegram", draft)).toEqual({ name: "Telegram", provider: "telegram", enabled: true, config: { bot_token: "test-token", chat_id: "-100123" } });
  });

  test("ntfy 서버 주소 비움 → 기본 서버", () => {
    expect(channelPayload(t, "ntfy", { ...emptyChannelDraft("ntfy"), topic: "plot_updates" }).config).toEqual({ server_url: "https://ntfy.sh", topic: "plot_updates", token: "" });
  });

  const email = { ...emptyChannelDraft("email"), smtp_host: "smtp.example.test", from_email: "sender@example.test", to_email: "viewer@example.test" };
  test.each([
    ["", "", true], ["user", "", false], ["", "secret", false], ["user", "secret", true], ["user", "   ", false], ["   ", "secret", false]
  ])("이메일 사용자 %o + 비밀번호 %o → 입력 완료 %s", (username, password, complete) => {
    expect(channelDraftIsComplete("email", { ...email, username, password })).toBe(complete);
  });

  test("이메일 포트 비움 → 입력 미완료", () => {
    expect(channelDraftIsComplete("email", { ...email, smtp_port: "" })).toBe(false);
  });

  test.each([
    ["수단만 고름", "discord", emptyChannelDraft("discord"), false],
    ["기본 포트/보안만", "email", emptyChannelDraft("email"), false],
    ["공백만 입력", "discord", { ...emptyChannelDraft("discord"), webhook_url: "   " }, false],
    ["주소 입력", "discord", { ...emptyChannelDraft("discord"), webhook_url: "https://discord.com/api/webhooks/1" }, true],
    ["기본 포트 바꿈", "email", { ...emptyChannelDraft("email"), smtp_port: "465" }, true]
  ] as const)("닫기 전 확인: %s → %s", (_, provider, draft, touched) => {
    expect(channelDraftTouched(provider, draft)).toBe(touched);
  });
});

describe("알림 연결 수정", () => {
  const ntfy: NotificationChannel = { ...channel, provider: "ntfy", name: "거실 ntfy", config: { server_url: "https://ntfy.sh", topic: "plot_old" }, stored_secrets: ["token"] };
  const email: NotificationChannel = {
    ...channel, provider: "email", stored_secrets: [],
    config: { smtp_host: "smtp.example.test", smtp_port: 587, security: "starttls", username: "", from_email: "sender@example.test", to_email: "viewer@example.test" }
  };

  test("저장된 연결 → 입력칸에 채움, 비밀 값은 비움", () => {
    expect(channelEditDraft(ntfy)).toEqual({ server_url: "https://ntfy.sh", topic: "plot_old", token: "" });
    expect(channelEditDraft(email).smtp_port).toBe("587");
    expect([...keptSecretKeys(ntfy, channelEditDraft(ntfy))]).toEqual(["token"]);
  });

  test("비밀 값 비움 → 저장된 값을 쓰니 입력 완료", () => {
    expect(channelEditIsComplete(channel, { webhook_url: "" })).toBe(true);
    expect([...keptSecretKeys({ ...ntfy, stored_secrets: [] }, channelEditDraft(ntfy))]).toEqual([]);
    expect(channelEditIsComplete(email, channelEditDraft(email))).toBe(true);
    expect(channelEditIsComplete(ntfy, { ...channelEditDraft(ntfy), topic: " " })).toBe(false);
  });

  test("서버 주소 바꿈 → 저장된 비밀 값은 새 서버로 안 보내니 다시 입력", () => {
    const gotify: NotificationChannel = { ...channel, provider: "gotify", config: { server_url: "https://push.example.test" }, stored_secrets: ["token"] };
    const moved = { ...channelEditDraft(gotify), server_url: "https://push.other.test" };
    expect([...keptSecretKeys(gotify, moved)]).toEqual([]);
    expect(channelEditIsComplete(gotify, moved)).toBe(false);
    expect(channelEditIsComplete(gotify, { ...moved, token: "gotify_new_token" })).toBe(true);
    expect([...keptSecretKeys(email, { ...channelEditDraft(email), smtp_host: "smtp.other.test" })]).toEqual([]);
  });

  test("서버 주소 바꿈 → 안 쓰게 된 비밀 값을 칸에서 안내", () => {
    expect([...droppedSecretKeys(ntfy, channelEditDraft(ntfy))]).toEqual([]);
    expect([...droppedSecretKeys(ntfy, { ...channelEditDraft(ntfy), server_url: "https://ntfy.other.test" })]).toEqual(["token"]);
    const signedIn: NotificationChannel = { ...email, config: { ...email.config, username: "viewer" }, stored_secrets: ["password"] };
    expect([...droppedSecretKeys(signedIn, { ...channelEditDraft(signedIn), smtp_host: "smtp.other.test" })]).toEqual(["password"]);
    expect([...droppedSecretKeys(signedIn, { ...channelEditDraft(signedIn), smtp_port: "2525" })]).toEqual(["password"]);
    expect([...droppedSecretKeys(signedIn, { ...channelEditDraft(signedIn), security: "none" })]).toEqual(["password"]);
  });

  test("비밀 값 지움 → 유지 목록에서 빠지고 저장할 때 삭제 요청", () => {
    const cleared = new Set(["token"]);
    expect([...keptSecretKeys(ntfy, channelEditDraft(ntfy), cleared)]).toEqual([]);
    expect([...droppedSecretKeys(ntfy, channelEditDraft(ntfy))]).toEqual([]);
    expect(channelEditPayload(ntfy, "거실 ntfy", channelEditDraft(ntfy), cleared).clear_secrets).toEqual(["token"]);
    expect("clear_secrets" in channelEditPayload(ntfy, "거실 ntfy", channelEditDraft(ntfy))).toBe(false);
  });

  test("수정 → 이름과 연결 키, 값은 앞뒤 공백 정리", () => {
    expect(channelEditPayload(ntfy, " 침실 ntfy ", { ...channelEditDraft(ntfy), topic: " plot_new " })).toEqual({
      name: "침실 ntfy", config: { server_url: "https://ntfy.sh", topic: "plot_new", token: "" }
    });
  });
});

test("알림 설정 저장 → 바로 화면에, 실패하면 서버 값으로 되돌림", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(listNotificationChannels).mockResolvedValue([channel]);
  vi.mocked(getNotificationSettings).mockResolvedValue(settings);
  let fail: (error: Error) => void = () => {};
  vi.mocked(updateNotificationSettings)
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
    .mockImplementationOnce(async (patch) => ({ ...settings, ...patch }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.settingsQuery.data).toEqual(settings));
  const shown = () => client.getQueryData<NotificationSettings>(queryKeys.notifications.settings);

  act(() => result.current.settingsMutation.mutate({ digest_enabled: true }));
  await waitFor(() => expect(shown()?.digest_enabled).toBe(true));
  await act(async () => fail(new Error("저장 실패")));
  await waitFor(() => expect(shown()?.digest_enabled).toBe(false));

  await act(async () => { await result.current.settingsMutation.mutateAsync({ lead_minutes: 30 }); });
  expect(shown()?.lead_minutes).toBe(30);
  client.clear();
});

test("연달아 바꿈 → 앞 저장의 응답이 뒤 값을 덮지 않음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(listNotificationChannels).mockResolvedValue([channel]);
  vi.mocked(getNotificationSettings).mockResolvedValue(settings);
  const answers: Array<() => void> = [];
  vi.mocked(updateNotificationSettings).mockImplementation((patch) => new Promise((resolve) => {
    answers.push(() => resolve({ ...settings, ...patch }));
  }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.settingsQuery.data).toEqual(settings));
  const shown = () => client.getQueryData<NotificationSettings>(queryKeys.notifications.settings);

  act(() => { result.current.settingsMutation.mutate({ digest_enabled: true }); result.current.settingsMutation.mutate({ digest_enabled: false }); });
  await waitFor(() => expect(answers).toHaveLength(1));
  await act(async () => answers[0]());
  expect(shown()?.digest_enabled).toBe(false);
  await waitFor(() => expect(answers).toHaveLength(2));
  await act(async () => answers[1]());
  await waitFor(() => expect(shown()?.digest_enabled).toBe(false));
  client.clear();
});

test("실패 뒤 다시 읽는 중에 또 바꿈 → 늦게 온 옛 값이 새 값을 덮지 않음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(listNotificationChannels).mockResolvedValue([channel]);
  let answerOld = () => {};
  vi.mocked(getNotificationSettings)
    .mockReset()
    .mockResolvedValueOnce(settings)
    .mockImplementationOnce(() => new Promise((resolve) => { answerOld = () => resolve(settings); }))
    .mockResolvedValue({ ...settings, lead_minutes: 30 });
  vi.mocked(updateNotificationSettings)
    .mockReset()
    .mockRejectedValueOnce(new Error("저장 실패"))
    .mockImplementationOnce(async (patch) => ({ ...settings, ...patch }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.settingsQuery.data).toEqual(settings));
  const shown = () => client.getQueryData<NotificationSettings>(queryKeys.notifications.settings);

  await act(async () => { await result.current.settingsMutation.mutateAsync({ digest_enabled: true }).catch(() => {}); });
  await waitFor(() => expect(getNotificationSettings).toHaveBeenCalledTimes(2));
  await act(async () => { await result.current.settingsMutation.mutateAsync({ lead_minutes: 30 }); });
  await act(async () => answerOld());
  await waitFor(() => expect(getNotificationSettings).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(result.current.settingsQuery.isFetching).toBe(false));
  expect(shown()?.lead_minutes).toBe(30);
  client.clear();
});

test("앞 저장이 실패해도 뒤 저장이 남음 → 뒤 저장이 끝날 때까지 다시 읽지 않고, 끝난 뒤 한 번만 읽음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(listNotificationChannels).mockResolvedValue([channel]);
  vi.mocked(getNotificationSettings).mockReset().mockResolvedValue(settings);
  let refuseFirst = () => {};
  let answerSecond = () => {};
  vi.mocked(updateNotificationSettings)
    .mockReset()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { refuseFirst = () => reject(new Error("저장 실패")); }))
    .mockImplementationOnce((patch) => new Promise((resolve) => { answerSecond = () => resolve({ ...settings, ...patch }); }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.settingsQuery.data).toEqual(settings));
  const shown = () => client.getQueryData<NotificationSettings>(queryKeys.notifications.settings);

  act(() => { result.current.settingsMutation.mutate({ digest_enabled: true }); result.current.settingsMutation.mutate({ lead_minutes: 30 }); });
  await waitFor(() => expect(updateNotificationSettings).toHaveBeenCalledTimes(1));
  await act(async () => refuseFirst());
  await waitFor(() => expect(updateNotificationSettings).toHaveBeenCalledTimes(2));
  expect(getNotificationSettings).toHaveBeenCalledTimes(1);
  expect(shown()?.lead_minutes).toBe(30);

  vi.mocked(getNotificationSettings).mockResolvedValue({ ...settings, lead_minutes: 30 });
  await act(async () => answerSecond());
  await waitFor(() => expect(getNotificationSettings).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.settingsQuery.isFetching).toBe(false));
  expect(shown()).toEqual({ ...settings, lead_minutes: 30 });
  client.clear();
});

test("스위치 저장 중에 테스트 알림 → 스위치는 새 값 그대로, 저장이 끝난 뒤 한 번만 다시 읽음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(getNotificationSettings).mockResolvedValue(settings);
  vi.mocked(listNotificationChannels).mockReset().mockResolvedValue([channel]);
  let landSwitch = () => {};
  vi.mocked(updateNotificationChannel).mockReset().mockImplementationOnce((_id, patch) => new Promise((resolve) => { landSwitch = () => resolve({ ...channel, ...patch }); }));
  // Tested before the switch reached the server
  vi.mocked(testNotificationChannel).mockReset().mockResolvedValue({ ...channel, last_tested_at: "2026-12-01T09:00:00Z", last_test_success: true });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.channelsQuery.data).toEqual([channel]));
  const shown = () => client.getQueryData<NotificationChannel[]>(queryKeys.notifications.channels)?.[0];

  act(() => { result.current.enabledMutation.mutate({ channelId: 1, enabled: false }); });
  await waitFor(() => expect(updateNotificationChannel).toHaveBeenCalledTimes(1));
  act(() => { result.current.testMutation.mutate(1); });
  await waitFor(() => expect(testNotificationChannel).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(shown()?.enabled).toBe(false);
  expect(listNotificationChannels).toHaveBeenCalledTimes(1);
  expect(result.current.testMutation.isPending).toBe(true);

  vi.mocked(listNotificationChannels).mockResolvedValue([{ ...channel, enabled: false, last_test_success: true }]);
  await act(async () => landSwitch());
  await waitFor(() => expect(listNotificationChannels).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.channelsQuery.isFetching).toBe(false));
  expect(shown()).toMatchObject({ enabled: false, last_test_success: true });
  await waitFor(() => expect(result.current.testMutation.isPending).toBe(false));
  client.clear();
});

test("테스트 알림 → 채널을 다시 읽어 올 때까지 테스트가 진행 중으로 남음", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  vi.mocked(getNotificationSettings).mockResolvedValue(settings);
  let answerReading = () => {};
  vi.mocked(listNotificationChannels)
    .mockReset()
    .mockResolvedValueOnce([channel])
    .mockImplementationOnce(() => new Promise((resolve) => { answerReading = () => resolve([channel]); }));
  vi.mocked(testNotificationChannel).mockReset().mockResolvedValue({ ...channel, last_test_success: true });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.channelsQuery.data).toEqual([channel]));

  act(() => { result.current.testMutation.mutate(1); });
  await waitFor(() => expect(listNotificationChannels).toHaveBeenCalledTimes(2));
  expect(result.current.testMutation.isPending).toBe(true);
  await act(async () => answerReading());
  await waitFor(() => expect(result.current.testMutation.isPending).toBe(false));
  client.clear();
});

test("읽기가 오는 중에 채널 삭제 → 늦게 온 옛 목록이 지운 채널을 되살리지 않고, 다시 읽을 때까지 삭제가 진행 중", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const other = { ...channel, id: 2, name: "다른 알림" };
  vi.mocked(getNotificationSettings).mockResolvedValue(settings);
  let answerOld = () => {};
  let answerNew = () => {};
  vi.mocked(listNotificationChannels)
    .mockReset()
    .mockResolvedValueOnce([channel, other])
    .mockImplementationOnce(() => new Promise((resolve) => { answerOld = () => resolve([channel, other]); }))
    .mockImplementationOnce(() => new Promise((resolve) => { answerNew = () => resolve([other]); }));
  vi.mocked(deleteNotificationChannel).mockReset().mockResolvedValue({ ok: true });
  const onDeleted = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted }), { wrapper });
  await waitFor(() => expect(result.current.channelsQuery.data).toEqual([channel, other]));

  act(() => { void result.current.channelsQuery.refetch(); });
  await waitFor(() => expect(listNotificationChannels).toHaveBeenCalledTimes(2));
  act(() => { result.current.deleteMutation.mutate(1); });
  await waitFor(() => expect(listNotificationChannels).toHaveBeenCalledTimes(3));
  expect(onDeleted).not.toHaveBeenCalled();
  expect(result.current.deleteMutation.isPending).toBe(true);

  await act(async () => answerOld());
  await act(async () => answerNew());
  await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  expect(result.current.channelsQuery.data).toEqual([other]);
  client.clear();
});

test("스위치 저장 중에 채널 추가 → 저장이 끝난 뒤 다시 읽어 새 채널과 스위치 새 값이 함께 보임", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const created = { ...channel, id: 2, name: "새 알림" };
  vi.mocked(getNotificationSettings).mockResolvedValue(settings);
  vi.mocked(listNotificationChannels).mockReset().mockResolvedValue([channel]);
  let landSwitch = () => {};
  vi.mocked(updateNotificationChannel).mockReset().mockImplementationOnce((_id, patch) => new Promise((resolve) => { landSwitch = () => resolve({ ...channel, ...patch }); }));
  vi.mocked(createNotificationChannel).mockReset().mockResolvedValue(created);
  const onCreated = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated, onDeleted() {} }), { wrapper });
  await waitFor(() => expect(result.current.channelsQuery.data).toEqual([channel]));

  act(() => { result.current.enabledMutation.mutate({ channelId: 1, enabled: false }); });
  await waitFor(() => expect(updateNotificationChannel).toHaveBeenCalledTimes(1));
  act(() => { result.current.createMutation.mutate({ name: "새 알림", provider: "discord", enabled: true, config: {} }); });
  await waitFor(() => expect(createNotificationChannel).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(listNotificationChannels).toHaveBeenCalledTimes(1);
  expect(result.current.channelsQuery.data).toEqual([{ ...channel, enabled: false }]);
  expect(onCreated).not.toHaveBeenCalled();

  vi.mocked(listNotificationChannels).mockResolvedValue([{ ...channel, enabled: false }, created]);
  await act(async () => landSwitch());
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
  expect(listNotificationChannels).toHaveBeenCalledTimes(2);
  expect(result.current.channelsQuery.data).toEqual([{ ...channel, enabled: false }, created]);
  client.clear();
});

test("연결 수정 창이 열린 동안 연결을 다시 읽음 → 입력도 변경 판단도 연 때의 연결 기준", async () => {
  const onClose = vi.fn();
  const props = {
    deleteError: null, deletePending: false, onClose, onDelete: vi.fn(), onSave: vi.fn(), onTest: vi.fn(),
    saveError: "", savePending: false, testPending: false
  };
  const { rerender } = render(<DialogPresence><NotificationChannelDialog channel={channel} {...props} /></DialogPresence>);
  rerender(<DialogPresence><NotificationChannelDialog channel={{ ...channel, name: "다른 탭에서 바꾼 이름" }} {...props} /></DialogPresence>);
  expect((screen.getByLabelText(ko.settings.notificationChannel.name) as HTMLInputElement).value).toBe(channel.name);
  await userEvent.click(screen.getAllByRole("button", { name: ko.common.dialogFrame.close })[0]);
  expect(onClose).toHaveBeenCalledOnce();
});
