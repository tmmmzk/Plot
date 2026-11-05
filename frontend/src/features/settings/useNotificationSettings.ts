import { useT } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import {
  createNotificationChannel,
  deleteNotificationChannel,
  getNotificationSettings,
  listNotificationChannels,
  testNotificationChannel,
  updateNotificationChannel,
  updateNotificationSettings
} from "../../api/notifications";
import { listLibrary } from "../../api/library";
import { useToast } from "../../components/feedback/Toast";
import { queryKeys } from "../../lib/queryKeys";
import type { NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationSettings, NotificationSettingsPatch } from "../../types/notifications";
import { latestNotificationMedia } from "./notificationOptions";

function replaceChannel(channels: NotificationChannel[] | undefined, updated: NotificationChannel) {
  return channels?.map((channel) => channel.id === updated.id ? updated : channel);
}

const enabledMutationKey = ["notification-channel-enabled"] as const;
const settingsMutationKey = ["notification-settings"] as const;

export function useNotificationSettings({ onCreated, onDeleted }: {
  onCreated: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const channelsQuery = useQuery({ queryKey: queryKeys.notifications.channels, queryFn: listNotificationChannels });
  const settingsQuery = useQuery({ queryKey: queryKeys.notifications.settings, queryFn: getNotificationSettings });
  const libraryQuery = useQuery({ queryKey: queryKeys.library.all, queryFn: () => listLibrary() });
  const mediaOptions = useMemo(() => latestNotificationMedia(libraryQuery.data), [libraryQuery.data]);

  const createMutation = useMutation({
    mutationFn: (payload: NotificationChannelCreate) => createNotificationChannel(payload),
    onSuccess: (created) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => [...(channels ?? []), created]);
      onCreated();
      showToast(t("settings.notificationFeedback.created"));
    }
  });
  // Switches show the new value at once; a failed save reads the server's again. Saves go one at a time, so
  // switching off and straight back on cannot reach the server in the other order, and an answer with another
  // save still queued behind it leaves the screen on the newer value.
  const queued = (mutationKey: readonly string[]) => queryClient.isMutating({ mutationKey }) > 1;
  const enabledMutation = useMutation({
    mutationKey: enabledMutationKey,
    scope: { id: "notification-channel-enabled" },
    mutationFn: ({ channelId, enabled }: { channelId: number; enabled: boolean }) => updateNotificationChannel(channelId, { enabled }),
    onMutate: ({ channelId, enabled }) => queryClient.setQueryData<NotificationChannel[]>(
      queryKeys.notifications.channels,
      (channels) => channels?.map((channel) => channel.id === channelId ? { ...channel, enabled } : channel)
    ),
    onSuccess: (updated) => {
      if (!queued(enabledMutationKey)) queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, updated));
    },
    onError: (error) => {
      showToast(error.message || t("settings.notificationFeedback.changeFailed"), "error");
      return queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels });
    }
  });
  const editMutation = useMutation({
    mutationFn: ({ channelId, patch }: { channelId: number; patch: NotificationChannelPatch }) => updateNotificationChannel(channelId, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, updated));
      showToast(t("settings.notificationFeedback.saved"));
    }
  });
  const settingsMutation = useMutation({
    mutationKey: settingsMutationKey,
    scope: { id: "notification-settings" },
    mutationFn: (patch: NotificationSettingsPatch) => updateNotificationSettings(patch),
    onMutate: (patch) => queryClient.setQueryData<NotificationSettings>(
      queryKeys.notifications.settings,
      (current) => current && { ...current, ...patch }
    ),
    onSuccess: (updated) => {
      if (!queued(settingsMutationKey)) queryClient.setQueryData(queryKeys.notifications.settings, updated);
    },
    onError: (error) => {
      showToast(error.message || t("settings.notificationFeedback.saveFailed"), "error");
      return queryClient.invalidateQueries({ queryKey: queryKeys.notifications.settings });
    }
  });
  const testMutation = useMutation({
    mutationFn: testNotificationChannel,
    onSuccess: (updated) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, updated));
      showToast(t("settings.notificationFeedback.tested"));
    },
    onError: (error) => showToast(error.message || t("settings.notificationFeedback.testFailed"), "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.channels })
  });
  const deleteMutation = useMutation({
    mutationFn: deleteNotificationChannel,
    onSuccess: (_result, channelId) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => channels?.filter((channel) => channel.id !== channelId));
      onDeleted();
      showToast(t("settings.notificationFeedback.deleted"));
    }
  });

  return { channelsQuery, createMutation, deleteMutation, editMutation, enabledMutation, mediaOptions, settingsMutation, settingsQuery, testMutation };
}
