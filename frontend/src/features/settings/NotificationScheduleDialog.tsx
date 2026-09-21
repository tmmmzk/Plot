import { faFloppyDisk, faPaperPlane, faTrashCan, faXmark } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent, useEffect, useState } from "react";

import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormField, Notice, OverflowText, Switch } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { mediaTypeLabels } from "../../lib/mediaDefinitions";
import type { LibrarySummary } from "../../types/library";
import type { NotificationChannel, NotificationMediaType, NotificationRule, NotificationRulePatch } from "../../types/notifications";
import { createScheduleDraft, leadOptions, sameSchedule, scheduleDraftIsComplete, schedulePatch, type ScheduleDraft } from "./notificationSchedule";

export function channelDestinationIdentifier(channel: NotificationChannel) {
  const segments = channel.destination_label.split("·").map((segment) => segment.trim()).filter(Boolean);
  return segments[segments.length - 1] ?? channel.destination_label;
}

export function NotificationScheduleDialog({ channel, deleteError, deletePending, mediaOptions, onClose, onDelete, onSave, onTest, rule, saveError, savePending, testPending }: {
  channel: NotificationChannel;
  deleteError: Error | null;
  deletePending: boolean;
  mediaOptions: LibrarySummary[];
  onClose: () => void;
  onDelete: () => void;
  onSave: (rulePatch: NotificationRulePatch) => void;
  onTest: () => void;
  rule?: NotificationRule;
  saveError: Error | null;
  savePending: boolean;
  testPending: boolean;
}) {
  const [schedule, setSchedule] = useState<ScheduleDraft | null>(() => rule ? createScheduleDraft(channel, rule) : null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  useEffect(() => {
    setSchedule(rule ? createScheduleDraft({ enabled: channel.enabled }, rule) : null);
    setConfirmingDelete(false);
  }, [channel.enabled, channel.id, rule]);
  const pending = deletePending || savePending || testPending;
  const changed = Boolean(schedule && rule && !sameSchedule(schedule, createScheduleDraft(channel, rule)));
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (confirmingDelete || pending || !schedule || !scheduleDraftIsComplete(schedule)) return;
    onSave(schedulePatch(schedule));
  };
  return <DialogFrame className={confirmingDelete ? "destructiveActionDialog" : "notificationDialog"} onClose={onClose} title={confirmingDelete ? "알림 삭제" : "알림 관리"}>
    {confirmingDelete ? <DestructiveActionConfirm
      confirmLabel="알림 삭제" subject={channel.name}
      description="채널과 연결된 알림 규칙을 삭제합니다. 삭제하면 되돌릴 수 없습니다."
      error={deleteError?.message} loading={deletePending} loadingLabel="알림 삭제 중"
      onCancel={() => setConfirmingDelete(false)} onConfirm={onDelete}
    /> : <form aria-busy={pending} className="notificationSettingsForm" onSubmit={save}>
      <div className="notificationDialogIdentity"><div>
        <OverflowText as="strong" tooltip={channel.name}>{channel.name}</OverflowText>
        <OverflowText tooltip={channelDestinationIdentifier(channel)}>{channelDestinationIdentifier(channel)}</OverflowText>
      </div><Switch checked={schedule?.enabled ?? false} disabled={pending || !rule} label={`${channel.name} 활성화`} onChange={(event) => setSchedule((current) => current ? { ...current, enabled: event.target.checked } : current)} /></div>
      {schedule ? <ScheduleFields draft={schedule} mediaOptions={mediaOptions} setDraft={(update) => setSchedule((current) => current ? update(current) : current)} /> : <Notice state="error">알림 규칙을 불러오지 못했습니다.</Notice>}
      {saveError && <Notice state="error">{saveError.message}</Notice>}
      <div className="notificationDialogActions">
        <ActionButton variant="danger" className="notificationDeleteButton" disabled={pending} onClick={() => setConfirmingDelete(true)} type="button"><FontAwesomeIcon icon={faTrashCan} />삭제</ActionButton>
        <div>
          <ActionButton data-dialog-close disabled={pending} type="button">취소</ActionButton>
          <ActionButton disabled={pending} loading={testPending} loadingLabel="전송 중" onClick={onTest} type="button"><FontAwesomeIcon icon={faPaperPlane} />테스트</ActionButton>
          <ActionButton variant="primary" disabled={pending || !changed || !schedule || !scheduleDraftIsComplete(schedule)} loading={savePending} loadingLabel="저장 중" type="submit"><FontAwesomeIcon icon={faFloppyDisk} />변경 저장</ActionButton>
        </div>
      </div>
    </form>}
  </DialogFrame>;
}

function ScheduleFields({ draft, mediaOptions, setDraft }: {
  draft: ScheduleDraft;
  mediaOptions: LibrarySummary[];
  setDraft: (update: (current: ScheduleDraft) => ScheduleDraft) => void;
}) {
  const availableMedia = mediaOptions.filter((item) => !draft.excludedMediaIds.includes(item.media_id));
  return <div className="notificationScheduleFields">
    <div className="notificationTimingFields">
      <FormField label="알림 방식">{(controlId) => <select className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, deliveryMode: event.target.value as ScheduleDraft["deliveryMode"] }))} value={draft.deliveryMode}>
        <option value="before">일정마다 알림</option><option value="daily_digest">하루 한 번 요약</option>
      </select>}</FormField>
      {draft.deliveryMode === "before" ? <FormField label="알림 시각">{(controlId) => <select className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, leadMinutes: Number(event.target.value) }))} value={draft.leadMinutes}>
        {leadOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>}</FormField> : <FormField label="요약 시간">{(controlId) => <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, digestTime: event.target.value }))} type="time" value={draft.digestTime} />}</FormField>}
    </div>
    <details className="notificationExceptions" open={draft.excludedMediaIds.length > 0}>
      <summary>제외 작품{draft.excludedMediaIds.length > 0 && <span>{draft.excludedMediaIds.length}</span>}</summary>
      <div className="notificationExceptionBody">
        <select aria-label="제외 작품 추가" className="formControl" disabled={!availableMedia.length} onChange={(event) => {
          const mediaId = Number(event.target.value);
          if (mediaId) setDraft((current) => ({ ...current, excludedMediaIds: [...current.excludedMediaIds, mediaId] }));
          event.target.value = "";
        }} value="">
          <option value="">{availableMedia.length ? "알림을 받지 않을 작품 추가…" : "더 추가할 작품이 없습니다"}</option>
          {availableMedia.map((item) => <option key={item.media_id} value={item.media_id}>{item.title} · {mediaTypeLabels[item.media_type as NotificationMediaType]}</option>)}
        </select>
        {draft.excludedMediaIds.length > 0 && <div className="notificationExcludedList">
          {draft.excludedMediaIds.map((mediaId) => {
            const item = mediaOptions.find((candidate) => candidate.media_id === mediaId);
            return <button key={mediaId} onClick={() => setDraft((current) => ({ ...current, excludedMediaIds: current.excludedMediaIds.filter((id) => id !== mediaId) }))} type="button">
              <span>{item?.title ?? `작품 ${mediaId}`}</span><FontAwesomeIcon icon={faXmark} />
            </button>;
          })}
        </div>}
      </div>
    </details>
  </div>;
}
