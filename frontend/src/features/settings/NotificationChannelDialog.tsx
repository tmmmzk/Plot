import { type FormEvent, useEffect, useMemo, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormError, FormField, Select, TextInput } from "../../components/ui";
import type { NotificationChannel, NotificationChannelPatch } from "../../types/notifications";
import { ConnectionFields } from "./NotificationConnectionDialog";
import { channelEditDraft, channelEditIsComplete, channelEditPayload, droppedSecretKeys, keptSecretKeys, type ChannelDraft } from "./notificationConfig";
import notificationStyles from "./notifications.module.css";

export function channelDestinationIdentifier(channel: NotificationChannel) {
  const segments = channel.destination_label.split("·").map((segment) => segment.trim()).filter(Boolean);
  return segments[segments.length - 1] ?? channel.destination_label;
}

export function NotificationChannelDialog({ channel, deleteError, deletePending, onClose, onDelete, onSave, onTest, saveError, savePending, testPending }: {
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
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Starts from the channel as opened; a save closes the dialog, so a refetch never resets what is being typed.
  const initialDraft = useMemo(() => channelEditDraft(channel), [channel]);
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
    confirmLabel: "삭제", subject: channel.name,
    description: "삭제하면 되돌릴 수 없습니다.",
    error: deleteError?.message, loading: deletePending, loadingLabel: "삭제 중",
    onCancel: () => setConfirmingDelete(false), onConfirm: onDelete, title: "알림 삭제"
  } : null} title="알림 관리">
    <form aria-busy={pending} className={notificationStyles.channelForm} onSubmit={submit}>
      {/* Fixed after creation; shown so the fields below read as that service's. */}
      <FormField label="전송 수단">{(controlId) => <Select disabled id={controlId} value={channel.provider}>
        <option value={channel.provider}>{channel.provider_label}</option>
      </Select>}</FormField>
      <FormField label="이름">{(controlId) => <TextInput id={controlId} maxLength={80} onChange={(event) => setName(event.target.value)} value={name} />}</FormField>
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
        <ActionButton variant="danger" disabled={pending} onClick={() => setConfirmingDelete(true)} type="button">삭제</ActionButton>
        <div>
          {/* A test goes to the stored connection, so it waits until an edit is saved. */}
          <ActionButton disabled={pending || dirty} loading={testPending} loadingLabel="전송 중" onClick={onTest} type="button">테스트</ActionButton>
          <ActionButton variant="primary" disabled={!dirty || !complete || deletePending || testPending} loading={savePending} loadingLabel="저장 중" type="submit">저장</ActionButton>
        </div>
      </div>
    </form>
  </DialogFrame>;
}
