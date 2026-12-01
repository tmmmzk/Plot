import { useT } from "../../i18n";
import { faPenToSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";

import { ActionButton, Notice, OverflowText, Select, SettingsRow, SettingsRows, SettingsSection, Switch, TextInput, TokenList } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DialogActions } from "../../components/dialog/DialogActions";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { SkeletonBlock } from "../../components/ui/Skeleton";
import type { ExcludedNotificationMedia, NotificationChannel, NotificationProvider, NotificationSettings as Settings, NotificationSettingsPatch } from "../../types/notifications";
import type { UserPreferences } from "../../types/preferences";
import { LibraryWorkPicker } from "../library/LibraryWorkPicker";
import pickerStyles from "../library/picker.module.css";
import { NotificationConnectionDialog } from "./NotificationConnectionDialog";
import { NotificationChannelsSkeleton } from "./SettingsSkeleton";
import { channelDestinationIdentifier, NotificationChannelDialog } from "./NotificationChannelDialog";
import { channelDraftIsComplete, channelPayload, emptyChannelDraft, type ChannelDraft } from "./notificationConfig";
import { leadOptions } from "./notificationOptions";
import { useExcludedNotificationMedia, useNotificationSettings } from "./useNotificationSettings";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";

export default function NotificationSettings({ locale }: { locale: UserPreferences["locale"] }) {
  const t = useT();
  const [creating, setCreating] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [provider, setProvider] = useState<NotificationProvider>("discord");
  const [channelForm, setChannelForm] = useState<ChannelDraft>(() => emptyChannelDraft());
  const { channelsQuery, createMutation, deleteMutation, editMutation, enabledMutation, settingsMutation, settingsQuery, testMutation } = useNotificationSettings({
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
    if (channelDraftIsComplete(provider, channelForm)) createMutation.mutate(channelPayload(t, provider, channelForm));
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

  const loadError = settingsQuery.error && <LoadError message={settingsQuery.error.message} onRetry={() => void settingsQuery.refetch()} />;

  return <div className={cx(settingsStyles.tabPanel, notificationStyles.settings)}>
    <SettingsSection
      headingActions={<ActionButton variant="primary" onClick={openCreate} size="compact"><FontAwesomeIcon icon={faPlus} />{t("settings.notifications.add")}</ActionButton>}
      title={t("settings.tabs.notifications")}
    >
      {channelsQuery.isLoading && <NotificationChannelsSkeleton />}
      {channelsQuery.error && <LoadError message={channelsQuery.error.message} onRetry={() => void channelsQuery.refetch()} />}
      {channelsQuery.data?.length === 0 && <Notice>{t("settings.notifications.empty")}</Notice>}
      {!!channelsQuery.data?.length && <ul className={notificationStyles.channelList}>
        {channelsQuery.data.map((channel) => <NotificationChannelListItem
          channel={channel}
          onEnabledChange={(enabled) => enabledMutation.mutate({ channelId: channel.id, enabled })}
          onManage={() => manage(channel.id)}
          key={channel.id}
        />)}
      </ul>}
    </SettingsSection>

    {/* A read that fails once settings are shown leaves them as they are, with a retry. */}
    {loadError}
    {!(settingsQuery.error && !settingsQuery.data) && <NotificationKinds onChange={(patch) => settingsMutation.mutate(patch)} settings={settingsQuery.data} />}
    <ExcludedWorks locale={locale} />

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
  const t = useT();
  return <li className={cx(notificationStyles.channelRow, channel.enabled ? "" : notificationStyles.isInactive)}>
    <div className={notificationStyles.channelIdentity}>
      <div className={notificationStyles.channelTitle}>
        <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
        <OverflowText as="small" tooltip={channelDestinationIdentifier(t, channel)}>{channelDestinationIdentifier(t, channel)}</OverflowText>
      </div>
    </div>
    <div className={notificationStyles.channelActions}>
      <ActionButton aria-label={t("settings.notifications.manageLabel", { name: channel.name })} onClick={onManage} size="compact" type="button" variant="raised">
        <FontAwesomeIcon icon={faPenToSquare} />{t("settings.notifications.manage")}</ActionButton>
      <Switch checked={channel.enabled} label={t("settings.notifications.enabledLabel", { name: channel.name })} onChange={(event) => onEnabledChange(event.target.checked)} />
    </div>
  </li>;
}

function NotificationKinds({ onChange, settings }: {
  onChange: (patch: NotificationSettingsPatch) => void;
  /** Missing while loading; the sections keep their place with placeholders. */
  settings?: Settings;
}) {
  const t = useT();
  const placeholder = <SkeletonBlock className={notificationStyles.kindSkeleton} />;
  return (
    <SettingsSection className={notificationStyles.kinds} title={t("settings.notifications.kinds")}>
      <SettingsRows>
        <SettingsRow description={t("settings.notifications.releaseDescription")} label={t("settings.notifications.release")}>
          {settings ? <div className={notificationStyles.kindControls}>
            <Select aria-label={t("settings.notifications.releaseTime")} disabled={!settings.release_enabled} onChange={(event) => onChange({ lead_minutes: Number(event.target.value) })} value={settings.lead_minutes}>
              {leadOptions.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </Select>
            <Switch checked={settings.release_enabled} label={t("settings.notifications.releaseEnabled")} onChange={(event) => onChange({ release_enabled: event.target.checked })} />
          </div> : placeholder}
        </SettingsRow>
        <SettingsRow description={t("settings.notifications.digestDescription")} label={t("settings.notifications.digest")}>
          {settings ? <div className={notificationStyles.kindControls}>
            <TextInput aria-label={t("settings.notifications.digestTime")} disabled={!settings.digest_enabled} onChange={(event) => { if (event.target.value) onChange({ digest_time: event.target.value }); }} type="time" value={settings.digest_time} />
            <Switch checked={settings.digest_enabled} label={t("settings.notifications.digestEnabled")} onChange={(event) => onChange({ digest_enabled: event.target.checked })} />
          </div> : placeholder}
        </SettingsRow>
      </SettingsRows>
    </SettingsSection>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return <div className={notificationStyles.loadError}>
    <Notice state="error">{message}</Notice>
    <ActionButton onClick={onRetry} size="compact">{t("app.retry")}</ActionButton>
  </div>;
}

/** The works left out of notifications: their chips, and a dialog that picks more from the library. */
function ExcludedWorks({ locale }: { locale: UserPreferences["locale"] }) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const { changeExcluded, changing, excludedQuery } = useExcludedNotificationMedia();
  const excluded = excludedQuery.data;
  // Shown in the dialog too, as the screen behind it cannot be used while it is open.
  const loadError = excludedQuery.error && <LoadError message={excludedQuery.error.message} onRetry={() => void excludedQuery.refetch()} />;
  return <>
    <SettingsSection
      headingActions={excluded && <ActionButton onClick={() => setPicking(true)} size="compact"><FontAwesomeIcon icon={faPlus} />{t("settings.notifications.addWork")}</ActionButton>}
      title={t("settings.notifications.excluded")}
    >
      {loadError}
      {excludedQuery.isPending ? <SkeletonBlock className={notificationStyles.exclusionSkeleton} />
        : excluded && (excluded.length ? <TokenList
          disabled={changing}
          tokens={excluded.map(({ id, title }) => ({ label: title, value: id }))}
          onRemove={(mediaId) => void changeExcluded(mediaId, false).catch(() => undefined)}
        /> : <Notice>{t("settings.notifications.noExcluded")}</Notice>)}
    </SettingsSection>
    <DialogPresence>{picking && excluded && <ExcludeWorksDialog
      excluded={excluded}
      loadError={loadError}
      locale={locale}
      onAdd={(mediaId) => changeExcluded(mediaId, true)}
      onClose={() => setPicking(false)}
    />}</DialogPresence>
  </>;
}

/** Library works to leave out of notifications, each saved as it is picked; the dialog stays open for more. */
function ExcludeWorksDialog({ excluded, loadError, locale, onAdd, onClose }: {
  excluded: ExcludedNotificationMedia[];
  loadError: ReactNode;
  locale: UserPreferences["locale"];
  onAdd: (mediaId: number) => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [adding, setAdding] = useState<number | null>(null);
  const added = useMemo(() => new Set(excluded.map(({ id }) => id)), [excluded]);
  const add = async (mediaId: number) => {
    setAdding(mediaId);
    try {
      await onAdd(mediaId);
    } finally {
      setAdding(null);
    }
  };
  return (
    <DialogFrame className={pickerStyles.pickerDialog} closeDisabled={adding !== null} onClose={onClose} title={t("settings.notifications.addExcluded")}>
      {loadError}
      <LibraryWorkPicker
        added={(work) => added.has(work.id)}
        emptyLabel={t("settings.notifications.emptyLibrary")}
        labels={{
          add: (title) => t("settings.notifications.excludeTitle", { title }),
          alreadyAdded: (title) => t("settings.notifications.alreadyExcluded", { title }),
          added: t("settings.notifications.excludedMark")
        }}
        locale={locale}
        onAdd={(work) => void add(work.id).catch(() => undefined)}
        onTextChange={setText}
        pendingKey={adding !== null ? `media:${adding}` : ""}
        text={text}
      />
      <DialogActions><ActionButton data-dialog-close disabled={adding !== null}>{t("common.dialogFrame.close")}</ActionButton></DialogActions>
    </DialogFrame>
  );
}
