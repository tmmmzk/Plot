import { useT } from "../../i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createNotificationChannel,
  deleteNotificationChannel,
  excludeNotificationMedia,
  getNotificationSettings,
  includeNotificationMedia,
  listExcludedNotificationMedia,
  listNotificationChannels,
  testNotificationChannel,
  updateNotificationChannel,
  updateNotificationSettings
} from "../../api/notifications";
import { useToast } from "../../components/feedback/Toast";
import { readAgainWhenSettled, restartReadings } from "../../lib/mutationQueue";
import { queryKeys } from "../../lib/queryKeys";
import type { NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationSettings, NotificationSettingsPatch } from "../../types/notifications";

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

  const createMutation = useMutation({
    mutationFn: (payload: NotificationChannelCreate) => createNotificationChannel(payload),
    onSuccess: (created) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => [...(channels ?? []), created]);
      onCreated();
    }
  });
  // Switches show the new value at once; a failed save reads the server's again once the saves behind it have landed,
  // so the reading does not put back what they show, and a reading still on its way when a switch is pressed is taken
  // again then rather than landing over it. Saves go one at a time, so switching off and straight back on cannot reach
  // the server in the other order, and an answer with another save still queued behind it leaves the screen on the
  // newer value.
  const queued = (mutationKey: readonly string[]) => queryClient.isMutating({ mutationKey }) > 1;
  const enabledMutation = useMutation({
    mutationKey: enabledMutationKey,
    scope: { id: "notification-channel-enabled" },
    mutationFn: ({ channelId, enabled }: { channelId: number; enabled: boolean }) => updateNotificationChannel(channelId, { enabled }),
    onMutate: async ({ channelId, enabled }) => {
      await restartReadings(queryClient, enabledMutationKey, queryKeys.notifications.channels);
      queryClient.setQueryData<NotificationChannel[]>(
        queryKeys.notifications.channels,
        (channels) => channels?.map((channel) => channel.id === channelId ? { ...channel, enabled } : channel)
      );
    },
    onSuccess: (updated) => {
      if (!queued(enabledMutationKey)) queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => replaceChannel(channels, updated));
    },
    onError: (error) => {
      showToast(error.message || t("settings.notificationFeedback.changeFailed"), "error");
      void readAgainWhenSettled(queryClient, enabledMutationKey, queryKeys.notifications.channels);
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
    onMutate: async (patch) => {
      await restartReadings(queryClient, settingsMutationKey, queryKeys.notifications.settings);
      queryClient.setQueryData<NotificationSettings>(queryKeys.notifications.settings, (current) => current && { ...current, ...patch });
    },
    onSuccess: (updated) => {
      if (!queued(settingsMutationKey)) queryClient.setQueryData(queryKeys.notifications.settings, updated);
    },
    onError: (error) => {
      showToast(error.message || t("settings.notificationFeedback.saveFailed"), "error");
      void readAgainWhenSettled(queryClient, settingsMutationKey, queryKeys.notifications.settings);
    }
  });
  // A test does not wait for the switches, so its answer may hold a channel from before one: the channels are read again
  // instead, once the switches' saves have landed, the test still on its way until then so the channel is not deleted
  // from under the reading.
  const testMutation = useMutation({
    mutationFn: testNotificationChannel,
    onSuccess: () => showToast(t("settings.notificationFeedback.tested")),
    onError: (error) => showToast(error.message || t("settings.notificationFeedback.testFailed"), "error"),
    onSettled: () => readAgainWhenSettled(queryClient, enabledMutationKey, queryKeys.notifications.channels)
  });
  const deleteMutation = useMutation({
    mutationFn: deleteNotificationChannel,
    onSuccess: (_result, channelId) => {
      queryClient.setQueryData<NotificationChannel[]>(queryKeys.notifications.channels, (channels) => channels?.filter((channel) => channel.id !== channelId));
      onDeleted();
    }
  });

  return { channelsQuery, createMutation, deleteMutation, editMutation, enabledMutation, settingsMutation, settingsQuery, testMutation };
}

/**
 * The works left out of notifications, a list of its own beside the settings. Each change sends one work and then
 * reads the list again, the change's button waiting until then; nothing is changed on the screen ahead of the server.
 */
export function useExcludedNotificationMedia() {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const excludedQuery = useQuery({ queryKey: queryKeys.notifications.excluded, queryFn: listExcludedNotificationMedia });
  const excludedMutation = useMutation({
    mutationFn: ({ mediaId, excluded }: { mediaId: number; excluded: boolean }) => excluded ? excludeNotificationMedia(mediaId) : includeNotificationMedia(mediaId),
    onError: (error) => showToast(error.message || t("settings.notificationFeedback.saveFailed"), "error"),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.excluded })
  });
  const changeExcluded = (mediaId: number, excluded: boolean) => excludedMutation.mutateAsync({ mediaId, excluded }).then(() => undefined);
  return { changeExcluded, changing: excludedMutation.isPending, excludedQuery };
}
