import { faPenToSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useState } from "react";

import { ActionButton, Notice, OverflowText, SettingsSection } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import type { NotificationChannel, NotificationProvider, NotificationRule } from "../../types/notifications";
import { NotificationConnectionDialog } from "./NotificationConnectionDialog";
import { NotificationChannelsSkeleton } from "./SettingsSkeleton";
import { channelDestinationIdentifier, NotificationScheduleDialog } from "./NotificationScheduleDialog";
import { channelDraftIsComplete, channelPayload, emptyChannelDraft, type ChannelDraft } from "./notificationConfig";
import { leadOptions } from "./notificationSchedule";
import { useNotificationSettings } from "./useNotificationSettings";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";

export default function NotificationSettings() {
  const [creating, setCreating] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [provider, setProvider] = useState<NotificationProvider>("discord");
  const [channelForm, setChannelForm] = useState<ChannelDraft>(() => emptyChannelDraft());
  const { channelsQuery, createMutation, deleteMutation, mediaOptions, rulesQuery, saveMutation, testMutation } = useNotificationSettings({
    onCreated: () => {
      setChannelForm(emptyChannelDraft(provider));
      setCreating(false);
    },
    onDeleted: () => setSelectedChannelId(null),
    onSaved: () => setSelectedChannelId(null)
  });

  const changeProvider = (nextProvider: NotificationProvider) => {
    setProvider(nextProvider);
    setChannelForm(emptyChannelDraft(nextProvider));
  };
  const submitChannel = (event: FormEvent) => {
    event.preventDefault();
    if (channelDraftIsComplete(provider, channelForm)) createMutation.mutate(channelPayload(provider, channelForm));
  };
  const openCreate = () => {
    createMutation.reset();
    setProvider("discord");
    setChannelForm(emptyChannelDraft());
    setCreating(true);
  };
  const loading = channelsQuery.isLoading || rulesQuery.isLoading;
  const queryError = channelsQuery.error || rulesQuery.error;
  const selectedChannel = channelsQuery.data?.find((channel) => channel.id === selectedChannelId) ?? null;
  const selectedRule = rulesQuery.data?.find((rule) => rule.channel_id === selectedChannelId);

  return <div className={cx(settingsStyles.tabPanel, notificationStyles.settings)}>
    <SettingsSection
      headingActions={<ActionButton variant="primary" onClick={openCreate} size="compact"><FontAwesomeIcon icon={faPlus} />알림 추가</ActionButton>}
      title="알림"
      description="작품 일정 알림을 받을 채널을 관리합니다. 알림 채널을 추가하면 작품 일정이 업데이트될 때마다 알림을 받을 수 있습니다."
    >
      {loading && <NotificationChannelsSkeleton />}
      {queryError && <Notice state="error">{queryError.message}</Notice>}
      {!loading && !queryError && channelsQuery.data?.length === 0 && <div className={notificationStyles.empty}><strong>등록된 알림이 없습니다.</strong><span>알림 추가를 눌러 받을 곳을 연결해 주세요.</span></div>}
      {!!channelsQuery.data?.length && <ul className={notificationStyles.channelList}>
        {channelsQuery.data.map((channel) => <NotificationChannelListItem
          channel={channel}
          onManage={() => setSelectedChannelId(channel.id)}
          rule={rulesQuery.data?.find((candidate) => candidate.channel_id === channel.id)}
          key={channel.id}
        />)}
      </ul>}
    </SettingsSection>

    <DialogPresence>{creating && <NotificationConnectionDialog
      draft={channelForm}
      error={createMutation.error?.message ?? ""}
      pending={createMutation.isPending}
      provider={provider}
      setDraft={setChannelForm}
      onChangeProvider={changeProvider}
      onClose={() => setCreating(false)}
      onSubmit={submitChannel}
    />}</DialogPresence>
    <DialogPresence>{selectedChannel && <NotificationScheduleDialog
      channel={selectedChannel}
      deleteError={deleteMutation.variables === selectedChannel.id ? deleteMutation.error : null}
      deletePending={deleteMutation.isPending && deleteMutation.variables === selectedChannel.id}
      mediaOptions={mediaOptions}
      rule={selectedRule}
      saveError={saveMutation.variables?.channelId === selectedChannel.id ? saveMutation.error : null}
      savePending={saveMutation.isPending && saveMutation.variables?.channelId === selectedChannel.id}
      testPending={testMutation.isPending && testMutation.variables === selectedChannel.id}
      onClose={() => setSelectedChannelId(null)}
      onDelete={() => deleteMutation.mutate(selectedChannel.id)}
      onSave={(rulePatch) => {
        if (!selectedRule) return;
        saveMutation.mutate({
          channelId: selectedChannel.id,
          enabled: rulePatch.enabled ?? selectedChannel.enabled,
          ruleId: selectedRule.id,
          rulePatch
        });
      }}
      onTest={() => testMutation.mutate(selectedChannel.id)}
    />}</DialogPresence>
  </div>;
}

function ruleTimingLabel(rule?: NotificationRule) {
  if (!rule) return "기본 설정을 준비하는 중";
  if (rule.delivery_mode === "daily_digest") return `매일 ${rule.digest_time.slice(0, 5)} · 하루 요약`;
  const lead = leadOptions.find(([value]) => value === rule.lead_minutes)?.[1] ?? `${rule.lead_minutes}분 전`;
  return `일정마다 ${lead}`;
}

function NotificationChannelListItem({ channel, onManage, rule }: { channel: NotificationChannel; onManage: () => void; rule?: NotificationRule }) {
  const enabled = channel.enabled && (rule?.enabled ?? true);
  return <li className={cx(notificationStyles.channelRow, enabled ? "" : notificationStyles.isInactive)}>
    <div className={notificationStyles.channelIdentity}>
      <div className={notificationStyles.channelTitle}>
        <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
        <OverflowText as="small" tooltip={channelDestinationIdentifier(channel)}>{channelDestinationIdentifier(channel)}</OverflowText>
      </div>
      <OverflowText className={notificationStyles.timingSummary} tooltip={`${ruleTimingLabel(rule)} · ${enabled ? "사용 중" : "꺼짐"}`}>{ruleTimingLabel(rule)} · {enabled ? "사용 중" : "꺼짐"}</OverflowText>
    </div>
    <ActionButton aria-label={`${channel.name} 알림 관리`} disabled={!rule} onClick={onManage} size="compact" type="button" variant="raised">
      <FontAwesomeIcon icon={faPenToSquare} />관리
    </ActionButton>
  </li>;
}
