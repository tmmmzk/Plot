import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import {
  createNotificationChannel,
  deleteNotificationChannel,
  listNotificationChannels,
  listNotificationRules,
  setNotificationEnabled,
  testNotificationChannel
} from "../../api/notifications";
import { listLibrary } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { queryKeys } from "../../lib/queryKeys";
import type { NotificationChannel, NotificationChannelCreate, NotificationRule, NotificationRulePatch } from "../../types/notifications";
import { latestNotificationMedia } from "./notificationSchedule";

function replaceChannel(channels: NotificationChannel[] | undefined, updated: NotificationChannel) {
  return channels?.map((channel) => channel.id === updated.id ? updated : channel);
}

function replaceRule(rules: NotificationRule[] | undefined, updated: NotificationRule) {
  return rules?.map((rule) => rule.id === updated.id ? updated : rule);
}

export function useNotificationSettings({ onCreated, onDeleted, onSaved }: {
  onCreated: () => void;
  onDeleted: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const channelsQuery = useQuery({ queryKey: queryKeys.notifications.channels, queryFn: listNotificationChannels });
  const rulesQuery = useQuery({ queryKey: queryKeys.notifications.rules, queryFn: listNotificationRules });
  const libraryQuery = useQuery({ queryKey: queryKeys.library.all, queryFn: () => listLibrary() });
  const mediaOptions = useMemo(() => latestNotificationMedia(libraryQuery.data), [libraryQuery.data]);

  const createMutation = useMutation({
    mutationFn: (payload: NotificationChannelCreate) => createNotificationChannel(payload),
    onSuccess: (created) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => [...(channels ?? []), created]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      onCreated();
      showToast("알림 채널을 추가했습니다");
    }
  });
  const saveMutation = useMutation({
    mutationFn: async ({ channelId, enabled, ruleId, rulePatch }: { channelId: number; enabled: boolean; ruleId: number; rulePatch: NotificationRulePatch }) => {
      const result = await setNotificationEnabled(channelId, enabled, ruleId, rulePatch);
      if (!result.rule) throw new Error("저장된 알림 규칙을 불러오지 못했습니다");
      return { channel: result.channel, rule: result.rule };
    },
    onSuccess: ({ channel, rule }) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, channel));
      queryClient.setQueryData<NotificationRule[]>(queryKeys.notifications.rules, (rules) => replaceRule(rules, rule));
      onSaved();
      showToast("알림 설정을 저장했습니다");
    },
    onError: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels }),
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules })
    ])
  });
  const testMutation = useMutation({
    mutationFn: testNotificationChannel,
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, updated));
      showToast("테스트 알림을 보냈습니다");
    },
    onError: (error) => showToast(error.message || "테스트 알림을 보내지 못했습니다", "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels })
  });
  const deleteMutation = useMutation({
    mutationFn: deleteNotificationChannel,
    onSuccess: (_result, channelId) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => channels?.filter((channel) => channel.id !== channelId));
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      onDeleted();
      showToast("알림 채널을 삭제했습니다");
    }
  });

  return { channelsQuery, createMutation, deleteMutation, mediaOptions, rulesQuery, saveMutation, testMutation };
}
