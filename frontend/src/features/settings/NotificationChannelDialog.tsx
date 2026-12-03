import { type Translate, useT } from "../../i18n";
import { type FormEvent, useEffect, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormError, FormField, Select, TextInput } from "../../components/ui";
import type { NotificationChannel, NotificationChannelPatch } from "../../types/notifications";
import { ConnectionFields } from "./NotificationConnectionDialog";
import { channelEditDraft, channelEditIsComplete, channelEditPayload, droppedSecretKeys, keptSecretKeys, type ChannelDraft } from "./notificationConfig";
import notificationStyles from "./notifications.module.css";

export function channelDestinationIdentifier(t: Translate, channel: NotificationChannel) {
  // A Pushbullet token reaches every device of its account, which its label (once "Pushbullet · 모든 기기") stands for.
  if (channel.provider === "pushbullet") return t("settings.notifications.allDevices");
  const segments = channel.destination_label.split("·").map((segment) => segment.trim()).filter(Boolean);
  return segments[segments.length - 1] ?? channel.destination_label;
}

export function NotificationChannelDialog({ channel: currentChannel, deleteError, deletePending, onClose, onDelete, onSave, onTest, saveError, savePending, testPending }: {
  channel: NotificationChannel;
  deleteError: Error | null;
  deletePending: boolean;
  onClose: () => void;
  onDelete: () => void;
  onSave: (patch: NotificationChannelPatch) => void;
  onTest: () => void;
  saveError: string;
  savePending: boolean;
  testPending: boolean;
}) {
  const t = useT();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The channel as opened is what the form edits and is compared with; a save closes the dialog, so a refetch while it is
  // open changes neither what is typed nor what it counts as changed.
  const [channel] = useState(currentChannel);
  const [initialDraft] = useState(() => channelEditDraft(channel));
  const [name, setName] = useState(channel.name);
  const [draft, setDraft] = useState<ChannelDraft>(initialDraft);
  const [cleared, setCleared] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => setConfirmingDelete(false), [channel.id]);
  const dirty = name !== channel.name || cleared.size > 0 || Object.keys(initialDraft).some((key) => draft[key] !== initialDraft[key]);
  const complete = Boolean(name.trim()) && channelEditIsComplete(channel, draft, cleared);
  const pending = deletePending || testPending || savePending;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dirty && complete) onSave(channelEditPayload(channel, name, draft, cleared));
  };
  return <DialogFrame className={notificationStyles.dialog} closeDisabled={pending} dirty={dirty} onClose={onClose} question={confirmingDelete ? {
    confirmLabel: t("settings.notificationChannel.delete"), subject: channel.name,
    description: t("settings.notificationChannel.deleteDescription"),
    error: deleteError?.message, loading: deletePending, loadingLabel: t("settings.notificationChannel.deleting"),
    onCancel: () => setConfirmingDelete(false), onConfirm: onDelete, title: t("settings.notificationChannel.deleteTitle")
  } : null} title={t("settings.notificationChannel.title")}>
    <form aria-busy={pending} className={notificationStyles.channelForm} onSubmit={submit}>
      {/* Fixed after creation; shown so the fields below read as that service's. */}
      <FormField label={t("settings.notificationChannel.provider")}>{(controlId) => <Select disabled id={controlId} value={channel.provider}>
        <option value={channel.provider}>{channel.provider_label}</option>
      </Select>}</FormField>
      <FormField label={t("settings.notificationChannel.name")}>{(controlId) => <TextInput id={controlId} maxLength={80} onChange={(event) => setName(event.target.value)} value={name} />}</FormField>
      <ConnectionFields draft={draft} provider={channel.provider} secrets={{
        stored: channel.stored_secrets,
        kept: keptSecretKeys(channel, draft, cleared),
        dropped: droppedSecretKeys(channel, draft),
        cleared,
        setCleared: (key, value) => setCleared((current) => {
          const next = new Set(current);
          if (value) next.add(key); else next.delete(key);
          return next;
        })
      }} setDraft={setDraft} />
      <FormError message={saveError} />
      <div className={notificationStyles.dialogActions}>
        <ActionButton variant="danger" disabled={pending} onClick={() => setConfirmingDelete(true)} type="button">{t("settings.notificationChannel.delete")}</ActionButton>
        <div>
          {/* A test goes to the stored connection, so it waits until an edit is saved. */}
          <ActionButton disabled={pending || dirty} loading={testPending} loadingLabel={t("settings.notificationChannel.sending")} onClick={onTest} type="button">{t("settings.notificationChannel.test")}</ActionButton>
          <ActionButton variant="primary" disabled={!dirty || !complete || deletePending || testPending} loading={savePending} loadingLabel={t("common.artworkCropStage.saving")} type="submit">{t("common.artworkFocusStage.save")}</ActionButton>
        </div>
      </div>
    </form>
  </DialogFrame>;
}
