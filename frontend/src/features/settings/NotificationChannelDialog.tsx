import { useEffect, useState } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, OverflowText } from "../../components/ui";
import type { NotificationChannel } from "../../types/notifications";
import notificationStyles from "./notifications.module.css";

export function channelDestinationIdentifier(channel: NotificationChannel) {
  const segments = channel.destination_label.split("·").map((segment) => segment.trim()).filter(Boolean);
  return segments[segments.length - 1] ?? channel.destination_label;
}

export function NotificationChannelDialog({ channel, deleteError, deletePending, onClose, onDelete, onTest, testPending }: {
  channel: NotificationChannel;
  deleteError: Error | null;
  deletePending: boolean;
  onClose: () => void;
  onDelete: () => void;
  onTest: () => void;
  testPending: boolean;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useEffect(() => setConfirmingDelete(false), [channel.id]);
  const pending = deletePending || testPending;
  return <DialogFrame className={notificationStyles.dialog} closeDisabled={pending} onClose={onClose} question={confirmingDelete ? {
    confirmLabel: "삭제", subject: channel.name,
    description: "삭제하면 되돌릴 수 없습니다.",
    error: deleteError?.message, loading: deletePending, loadingLabel: "삭제 중",
    onCancel: () => setConfirmingDelete(false), onConfirm: onDelete, title: "알림 삭제"
  } : null} title="알림 관리">
    <div aria-busy={pending} className={notificationStyles.settingsForm}>
      <div className={notificationStyles.dialogIdentity}><div>
        <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
        <OverflowText tooltip={channelDestinationIdentifier(channel)}>{channelDestinationIdentifier(channel)}</OverflowText>
      </div></div>
      <div className={notificationStyles.dialogActions}>
        <ActionButton variant="danger" disabled={pending} onClick={() => setConfirmingDelete(true)} type="button">삭제</ActionButton>
        <div>
          <ActionButton disabled={pending} loading={testPending} loadingLabel="전송 중" onClick={onTest} type="button">테스트</ActionButton>
        </div>
      </div>
    </div>
  </DialogFrame>;
}
