import { useT } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createNotificationChannel,
  deleteNotificationChannel,
  excludeNotificationMedia,
  getNotificationSettings,
  includeNotificationMedia,
  listNotificationChannels,
  testNotificationChannel,
  updateNotificationChannel,
  updateNotificationSettings
} from "../../api/notifications";
import { useToast } from "../../components/feedback/Toast";
import { queryKeys } from "../../lib/queryKeys";
import type { NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationSettings, NotificationSettingsPatch } from "../../types/notifications";

function replaceChannel(channels: NotificationChannel[] | undefined, updated: NotificationChannel) {
  return channels?.map((channel) => channel.id === updated.id ? updated : channel);
}

const enabledMutationKey = ["notification-channel-enabled"] as const;
const settingsMutationKey = ["notification-settings"] as const;
const excludedMutationKey = ["notification-excluded"] as const;

export function useNotificationSettings({ onCreated, onDeleted }: {
  onCreated: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const channelsQuery = useQuery({ queryKey: queryKeys.notifications.channels, queryFn: listNotificationChannels });
  const settingsQuery = useQuery({ queryKey: queryKeys.notifications.settings, queryFn: getNotificationSettings });

  const createMutation = useMutation({
    mutationFn: (payload: NotificationChannelCreate) => createNotificationChannel(payload),
    onSuccess: (created) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => [...(channels ?? []), created]);
      onCreated();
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
      // The excluded works are the exclusion requests' to change; an answer to this save leaves them as they are.
      if (!queued(settingsMutationKey)) queryClient.setQueryData<NotificationSettings>(queryKeys.notifications.settings, (current) => ({
        ...updated, excluded_media: current?.excluded_media ?? updated.excluded_media
      }));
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
    }
  });

  // Each work goes on or off the exclusions by itself, so the server never takes back another change. One taken off
  // leaves the screen at once; one added shows once the server answers with its title. The list is read again
  // once the last change is done, if any failed.
  const excludedMutation = useMutation({
    mutationKey: excludedMutationKey,
    scope: { id: "notification-excluded" },
    mutationFn: ({ mediaId, excluded }: { mediaId: number; excluded: boolean }) => excluded ? excludeNotificationMedia(mediaId) : includeNotificationMedia(mediaId),
    onMutate: ({ mediaId, excluded }) => {
      if (!excluded) queryClient.setQueryData<NotificationSettings>(queryKeys.notifications.settings, (current) => current && {
        ...current, excluded_media: current.excluded_media.filter(({ id }) => id !== mediaId)
      });
    },
    onSuccess: (updated) => {
      if (!queued(excludedMutationKey)) queryClient.setQueryData<NotificationSettings>(queryKeys.notifications.settings, (current) => current && {
        ...current, excluded_media: updated.excluded_media
      });
    },
    onError: (error) => {
      showToast(error.message || t("settings.notificationFeedback.saveFailed"), "error");
      if (!queued(excludedMutationKey)) return queryClient.invalidateQueries({ queryKey: queryKeys.notifications.settings });
    }
  });
  const changeExcluded = (mediaId: number, excluded: boolean) => excludedMutation.mutateAsync({ mediaId, excluded }).then(() => undefined);

  return { changeExcluded, channelsQuery, createMutation, deleteMutation, editMutation, enabledMutation, settingsMutation, settingsQuery, testMutation };
}
