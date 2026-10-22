import { readFileSync } from "node:fs";
import { join } from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";

import { listLibrary } from "../src/api/library";
import { listNotificationChannels, listNotificationRules, setNotificationEnabled } from "../src/api/notifications";
import { DialogPresence } from "../src/components/dialog/DialogPresence";
import { ToastProvider } from "../src/components/feedback/Toast";
import { NotificationScheduleDialog } from "../src/features/settings/NotificationScheduleDialog";
import { channelDraftIsComplete, channelDraftTouched, channelPayload, emptyChannelDraft, providerConnectionConfigurations, providerOptions } from "../src/features/settings/notificationConfig";
import { createScheduleDraft, sameSchedule, schedulePatch } from "../src/features/settings/notificationSchedule";
import { useNotificationSettings } from "../src/features/settings/useNotificationSettings";
import { queryKeys } from "../src/lib/queryKeys";
import type { NotificationChannel, NotificationRule } from "../src/types/notifications";

vi.mock("../src/api/notifications");
vi.mock("../src/api/library", () => ({ listLibrary: vi.fn() }));

const channel: NotificationChannel = {
  id: 1, name: "알림", provider: "discord", provider_label: "Discord", enabled: true, destination_label: "Discord", rule_count: 1,
  last_tested_at: null, last_test_success: null, last_error: "", created_at: "", updated_at: ""
};
const rule: NotificationRule = {
  id: 2, name: "", channel_id: 1, channel_name: "알림", enabled: true, delivery_mode: "before", delivery_mode_label: "", lead_minutes: 60,
  include_date_only: false, date_only_time: "09:00:00", digest_time: "09:00:00", digest_days_ahead: 0,
  media_types: ["movie"], event_kinds: ["release"], tracking_statuses: ["planned"], excluded_media_ids: [3], created_at: "", updated_at: ""
};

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

  test.each(clientProviders)("%s 입력칸 → 서버 연결 키와 같음", (provider) => {
    expect(providerConnectionConfigurations[provider].rows.flat().map((field) => field.key).sort()).toEqual(serverKeys[provider]);
  });
});

describe("알림 수단 입력", () => {
  test("입력 → 서버 연결 키 그대로, 이름은 수단 이름, 값은 앞뒤 공백 정리", () => {
    const draft = { ...emptyChannelDraft("telegram"), bot_token: "test-token", chat_id: " -100123 " };
    expect(channelDraftIsComplete("telegram", draft)).toBe(true);
    expect(channelPayload("telegram", draft)).toEqual({ name: "Telegram", provider: "telegram", enabled: true, config: { bot_token: "test-token", chat_id: "-100123" } });
  });

  test("ntfy 서버 주소 비움 → 기본 서버", () => {
    expect(channelPayload("ntfy", { ...emptyChannelDraft("ntfy"), topic: "plot_updates" }).config).toEqual({ server_url: "https://ntfy.sh", topic: "plot_updates", token: "" });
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

describe("알림 일정", () => {
  test("편집 중 제외 작품 추가 → 서버 응답은 그대로", () => {
    const draft = createScheduleDraft(channel, rule);
    draft.excludedMediaIds.push(5);
    expect(rule.excluded_media_ids).toEqual([3]);
    expect(sameSchedule(draft, createScheduleDraft(channel, rule))).toBe(false);
  });

  test("하루 요약으로 바꿈 → 저장할 값", () => {
    const draft = { ...createScheduleDraft(channel, rule), deliveryMode: "daily_digest" as const, digestTime: "10:30" };
    expect(schedulePatch(draft)).toMatchObject({ enabled: true, delivery_mode: "daily_digest", lead_minutes: 60, digest_time: "10:30", digest_days_ahead: 0, excluded_media_ids: [3] });
  });
});

test("알림 저장 실패 → 서버 상태 다시 읽고, 같은 화면에서 다시 저장", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let server = { channel, rule };
  vi.mocked(listNotificationChannels).mockImplementation(async () => [server.channel]);
  vi.mocked(listNotificationRules).mockImplementation(async () => [server.rule]);
  vi.mocked(listLibrary).mockResolvedValue([]);
  vi.mocked(setNotificationEnabled)
    .mockRejectedValueOnce(new Error("저장 실패"))
    .mockImplementationOnce(async () => {
      server = { channel: { ...channel, enabled: false }, rule: { ...rule, enabled: false } };
      return server;
    });
  const onSaved = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><ToastProvider>{children}</ToastProvider></QueryClientProvider>;
  const { result } = renderHook(() => useNotificationSettings({ onCreated() {}, onDeleted() {}, onSaved }), { wrapper });
  await waitFor(() => expect(result.current.channelsQuery.data).toEqual([channel]));
  const off = { channelId: 1, enabled: false, ruleId: 2, rulePatch: { enabled: false } };

  await act(async () => { await expect(result.current.saveMutation.mutateAsync(off)).rejects.toThrow("저장 실패"); });
  expect(onSaved).not.toHaveBeenCalled();
  expect(client.getQueryData<NotificationChannel[]>(queryKeys.notifications.channels)?.[0].enabled).toBe(true);

  await act(async () => { await result.current.saveMutation.mutateAsync(off); });
  expect(onSaved).toHaveBeenCalledOnce();
  expect(client.getQueryData<NotificationChannel[]>(queryKeys.notifications.channels)?.[0].enabled).toBe(false);
  client.clear();
});

describe("알림 일정 창", () => {
  const onSave = vi.fn();
  const dialog = (shown: NotificationChannel) => (
    <DialogPresence>
      <NotificationScheduleDialog
        channel={shown} deleteError={null} deletePending={false} mediaOptions={[]} onClose={() => {}} onDelete={() => {}} onSave={onSave} onTest={() => {}}
        rule={rule} saveError={null} savePending={false} testPending={false}
      />
    </DialogPresence>
  );
  const lead = () => screen.getByLabelText("알림 시각");

  test("테스트 알림 결과가 와도 → 편집 중인 일정 유지, 저장하면 그 값", async () => {
    const view = render(dialog(channel));
    await userEvent.selectOptions(lead(), "30");
    view.rerender(dialog({ ...channel, last_tested_at: "2026-09-20T07:00:00Z", last_test_success: true }));
    expect(lead()).toHaveValue("30");
    await userEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(onSave.mock.lastCall?.[0]).toMatchObject({ lead_minutes: 30 });
  });

  test("다른 채널로 바뀜 → 그 채널 일정으로", async () => {
    const view = render(dialog(channel));
    await userEvent.selectOptions(lead(), "30");
    view.rerender(dialog({ ...channel, id: 3 }));
    expect(lead()).toHaveValue("60");
  });
});
