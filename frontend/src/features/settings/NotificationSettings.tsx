import { useT } from "../../i18n";
import { faPenToSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useState } from "react";

import { ActionButton, Notice, OverflowText, Select, SettingsRow, SettingsRows, SettingsSection, Switch, TextInput, TokenSelect } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { SkeletonBlock } from "../../components/ui/Skeleton";
import { categoryLabels } from "../../lib/mediaDefinitions";
import type { LibraryRecord } from "../../types/library";
import type { NotificationChannel, NotificationMediaType, NotificationProvider, NotificationSettings as Settings, NotificationSettingsPatch } from "../../types/notifications";
import { NotificationConnectionDialog } from "./NotificationConnectionDialog";
import { NotificationChannelsSkeleton } from "./SettingsSkeleton";
import { channelDestinationIdentifier, NotificationChannelDialog } from "./NotificationChannelDialog";
import { channelDraftIsComplete, channelPayload, emptyChannelDraft, type ChannelDraft } from "./notificationConfig";
import { leadOptions } from "./notificationOptions";
import { useNotificationSettings } from "./useNotificationSettings";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";

export default function NotificationSettings() {
  const [creating, setCreating] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [provider, setProvider] = useState<NotificationProvider>("discord");
  const [channelForm, setChannelForm] = useState<ChannelDraft>(() => emptyChannelDraft());
  const { channelsQuery, createMutation, deleteMutation, editMutation, enabledMutation, mediaOptions, settingsMutation, settingsQuery, testMutation } = useNotificationSettings({
    onCreated: () => {
      setChannelForm(emptyChannelDraft(provider));
      setCreating(false);
    },
    onDeleted: () => setSelectedChannelId(null)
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
  const selectedChannel = channelsQuery.data?.find((channel) => channel.id === selectedChannelId) ?? null;
  const manage = (channelId: number) => {
    editMutation.reset();
    setSelectedChannelId(channelId);
  };

  return <div className={cx(settingsStyles.tabPanel, notificationStyles.settings)}>
    <SettingsSection
      headingActions={<ActionButton variant="primary" onClick={openCreate} size="compact"><FontAwesomeIcon icon={faPlus} />알림 추가</ActionButton>}
      title="알림"
    >
      {channelsQuery.isLoading && <NotificationChannelsSkeleton />}
      {channelsQuery.error && <Notice state="error">{channelsQuery.error.message}</Notice>}
      {channelsQuery.data?.length === 0 && <div className={notificationStyles.empty}><strong>등록된 알림이 없습니다.</strong></div>}
      {!!channelsQuery.data?.length && <ul className={notificationStyles.channelList}>
        {channelsQuery.data.map((channel) => <NotificationChannelListItem
          channel={channel}
          onEnabledChange={(enabled) => enabledMutation.mutate({ channelId: channel.id, enabled })}
          onManage={() => manage(channel.id)}
          key={channel.id}
        />)}
      </ul>}
    </SettingsSection>

    {settingsQuery.error
      ? <Notice state="error">{settingsQuery.error.message}</Notice>
      : <NotificationKinds mediaOptions={mediaOptions} onChange={(patch) => settingsMutation.mutate(patch)} settings={settingsQuery.data} />}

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
    <DialogPresence>{selectedChannel && <NotificationChannelDialog
      channel={selectedChannel}
      deleteError={deleteMutation.variables === selectedChannel.id ? deleteMutation.error : null}
      deletePending={deleteMutation.isPending && deleteMutation.variables === selectedChannel.id}
      testPending={testMutation.isPending && testMutation.variables === selectedChannel.id}
      onClose={() => setSelectedChannelId(null)}
      onDelete={() => deleteMutation.mutate(selectedChannel.id)}
      onSave={(patch) => editMutation.mutate({ channelId: selectedChannel.id, patch }, { onSuccess: () => setSelectedChannelId(null) })}
      onTest={() => testMutation.mutate(selectedChannel.id)}
      saveError={editMutation.error?.message ?? ""}
      savePending={editMutation.isPending}
    />}</DialogPresence>
  </div>;
}

function NotificationChannelListItem({ channel, onEnabledChange, onManage }: {
  channel: NotificationChannel;
  onEnabledChange: (enabled: boolean) => void;
  onManage: () => void;
}) {
  return <li className={cx(notificationStyles.channelRow, channel.enabled ? "" : notificationStyles.isInactive)}>
    <div className={notificationStyles.channelIdentity}>
      <div className={notificationStyles.channelTitle}>
        <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
        <OverflowText as="small" tooltip={channelDestinationIdentifier(channel)}>{channelDestinationIdentifier(channel)}</OverflowText>
      </div>
    </div>
    <div className={notificationStyles.channelActions}>
      <ActionButton aria-label={`${channel.name} 관리`} onClick={onManage} size="compact" type="button" variant="raised">
        <FontAwesomeIcon icon={faPenToSquare} />관리
      </ActionButton>
      <Switch checked={channel.enabled} label={`${channel.name} 사용`} onChange={(event) => onEnabledChange(event.target.checked)} />
    </div>
  </li>;
}

function NotificationKinds({ mediaOptions, onChange, settings }: {
  mediaOptions: LibraryRecord[];
  onChange: (patch: NotificationSettingsPatch) => void;
  /** Missing while loading; the sections keep their place with placeholders. */
  settings?: Settings;
}) {
  const t = useT();
  const placeholder = <SkeletonBlock className={notificationStyles.kindSkeleton} />;
  return <>
    <SettingsSection className={notificationStyles.kinds} title="알림 종류">
      <SettingsRows>
        <SettingsRow description="공개 일정마다 미리 알립니다." label="일정 알림">
          {settings ? <div className={notificationStyles.kindControls}>
            <Select aria-label="일정 알림 시각" disabled={!settings.release_enabled} onChange={(event) => onChange({ lead_minutes: Number(event.target.value) })} value={settings.lead_minutes}>
              {leadOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
            <Switch checked={settings.release_enabled} label="일정 알림 사용" onChange={(event) => onChange({ release_enabled: event.target.checked })} />
          </div> : placeholder}
        </SettingsRow>
        <SettingsRow description="그날 일정을 모아 한 번에 알립니다." label="하루 요약">
          {settings ? <div className={notificationStyles.kindControls}>
            <TextInput aria-label="하루 요약 시각" disabled={!settings.digest_enabled} onChange={(event) => { if (event.target.value) onChange({ digest_time: event.target.value }); }} type="time" value={settings.digest_time} />
            <Switch checked={settings.digest_enabled} label="하루 요약 사용" onChange={(event) => onChange({ digest_enabled: event.target.checked })} />
          </div> : placeholder}
        </SettingsRow>
      </SettingsRows>
    </SettingsSection>
    <SettingsSection title="제외 작품">
      {settings ? <TokenSelect
        ariaLabel="제외 작품 추가"
        emptyLabel="더 추가할 작품이 없습니다"
        missingLabel={(mediaId) => `작품 ${mediaId}`}
        options={mediaOptions.map(({ item }) => ({
          label: item.title,
          value: item.id,
          detail: categoryLabels(t)[item.classification.effective as NotificationMediaType]
        }))}
        placeholder="작품 추가…"
        values={settings.excluded_media_ids}
        onChange={(excludedMediaIds) => onChange({ excluded_media_ids: excludedMediaIds })}
      /> : <SkeletonBlock className={notificationStyles.exclusionSkeleton} />}
    </SettingsSection>
  </>;
}
