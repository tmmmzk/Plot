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
import type { ExcludedNotificationMedia, NotificationChannel, NotificationChannelCreate, NotificationChannelPatch, NotificationSettings, NotificationSettingsPatch } from "../../types/notifications";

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

  // Adding, editing, testing or deleting a channel reads the channels again rather than putting its answer in them, so a
  // reading already on its way cannot land over the change, and an answer taken before a switch's save cannot undo the
  // switch: the reading waits for those saves. Each stays on its way until the channels have been read.
  const readChannelsAgain = () => readAgainWhenSettled(queryClient, enabledMutationKey, queryKeys.notifications.channels);
  const createMutation = useMutation({
    mutationFn: (payload: NotificationChannelCreate) => createNotificationChannel(payload),
    onSuccess: async () => {
      await readChannelsAgain();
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
    onSuccess: async () => {
      await readChannelsAgain();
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
  // A test records its result on the channel whether it succeeds or not.
  const testMutation = useMutation({
    mutationFn: testNotificationChannel,
    onSuccess: () => showToast(t("settings.notificationFeedback.tested")),
    onError: (error) => showToast(error.message || t("settings.notificationFeedback.testFailed"), "error"),
    onSettled: readChannelsAgain
  });
  const deleteMutation = useMutation({
    mutationFn: deleteNotificationChannel,
    onSuccess: async () => {
      await readChannelsAgain();
      onDeleted();
    }
  });

  return { channelsQuery, createMutation, deleteMutation, editMutation, enabledMutation, settingsMutation, settingsQuery, testMutation };
}

const excludedMutationKey = ["notification-excluded"] as const;

/**
 * The works left out of notifications, a list of its own beside the settings. A change shows at once, as the switches
 * do, and changes are sent one after another; the last answer holds the list as it then is, and a failed change reads
 * it again once the changes behind it have landed.
 */
export function useExcludedNotificationMedia() {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const excludedQuery = useQuery({ queryKey: queryKeys.notifications.excluded, queryFn: listExcludedNotificationMedia });
  const excludedMutation = useMutation({
    mutationKey: excludedMutationKey,
    scope: { id: "notification-excluded" },
    mutationFn: ({ work, excluded }: { work: ExcludedNotificationMedia; excluded: boolean }) => excluded ? excludeNotificationMedia(work.id) : includeNotificationMedia(work.id),
    onMutate: async ({ work, excluded }) => {
      await restartReadings(queryClient, excludedMutationKey, queryKeys.notifications.excluded);
      // The server lists them by ID.
      queryClient.setQueryData<ExcludedNotificationMedia[]>(queryKeys.notifications.excluded, (current) => {
        const others = current?.filter(({ id }) => id !== work.id);
        return others && (excluded ? [...others, work].sort((a, b) => a.id - b.id) : others);
      });
    },
    onSuccess: (excluded) => {
      if (queryClient.isMutating({ mutationKey: excludedMutationKey }) <= 1) queryClient.setQueryData(queryKeys.notifications.excluded, excluded);
    },
    onError: (error) => {
      showToast(error.message || t("settings.notificationFeedback.saveFailed"), "error");
      void readAgainWhenSettled(queryClient, excludedMutationKey, queryKeys.notifications.excluded);
    }
  });
  const changeExcluded = (work: ExcludedNotificationMedia, excluded: boolean) => excludedMutation.mutate({ work, excluded });
  return { changeExcluded, excludedQuery };
}
