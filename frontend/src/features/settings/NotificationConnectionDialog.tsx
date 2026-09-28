import { faArrowUpRightFromSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type FormEvent } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormField, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import type { NotificationProvider } from "../../types/notifications";
import {
  channelDraftIsComplete,
  channelDraftTouched,
  providerConnectionConfigurations,
  providerOptions,
  type ChannelDraft
} from "./notificationConfig";

function ConnectionFields({ draft, provider, setDraft }: {
  draft: ChannelDraft;
  provider: NotificationProvider;
  setDraft: (update: (current: ChannelDraft) => ChannelDraft) => void;
}) {
  const configuration = providerConnectionConfigurations[provider];
  if (configuration) {
    return <div className="notificationEmailFields">
      {configuration.rows.map((row, rowIndex) => <div className={`notificationConnectionFields${row.length === 1 ? " singleField" : ""}`} key={rowIndex}>
        {row.map((field) => <FormField label={field.label} key={field.configKey}>{(controlId) => <input
          autoComplete={field.type === "password" ? "new-password" : undefined}
          className="formControl"
          id={controlId}
          onChange={(event) => setDraft((current) => ({ ...current, [field.draftKey]: event.target.value }))}
          placeholder={field.placeholder}
          type={field.type ?? "text"}
          value={draft[field.draftKey]}
        />}</FormField>)}
      </div>)}
      {configuration.setupUrl && <a className="settingsHelpLink" href={configuration.setupUrl} rel="noreferrer" target="_blank">
        설정 방법 <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
      </a>}
    </div>;
  }
  return <div className="notificationEmailFields">
    <div className="notificationConnectionFields threeFields">
      <FormField label="SMTP 서버">{(controlId) => <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, smtpHost: event.target.value }))} placeholder="smtp.example.com" value={draft.smtpHost} />}</FormField>
      <FormField label="포트">{(controlId) => <input className="formControl" id={controlId} max="65535" min="1" onChange={(event) => setDraft((current) => ({ ...current, smtpPort: event.target.value }))} type="number" value={draft.smtpPort} />}</FormField>
      <FormField label="보안">{(controlId) => <select className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, security: event.target.value }))} value={draft.security}>
        <option value="starttls">STARTTLS</option><option value="ssl">SSL/TLS</option><option value="none">사용 안 함</option>
      </select>}</FormField>
    </div>
    <div className="notificationConnectionFields">
      <FormField label="사용자 이름">{(controlId) => <input autoComplete="username" className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, username: event.target.value }))} value={draft.username} />}</FormField>
      <FormField label="비밀번호">{(controlId) => <input autoComplete="new-password" className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, password: event.target.value }))} type="password" value={draft.password} />}</FormField>
    </div>
    <div className="notificationConnectionFields">
      <FormField label="보내는 이메일">{(controlId) => <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, fromEmail: event.target.value }))} type="email" value={draft.fromEmail} />}</FormField>
      <FormField label="받는 이메일">{(controlId) => <input className="formControl" id={controlId} onChange={(event) => setDraft((current) => ({ ...current, toEmail: event.target.value }))} type="email" value={draft.toEmail} />}</FormField>
    </div>
    <a className="settingsHelpLink" href="https://appriseit.com/services/email/" rel="noreferrer" target="_blank">설정 방법 <FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>
  </div>;
}

export function NotificationConnectionDialog({ draft, error, onChangeProvider, onClose, onSubmit, pending, provider, setDraft }: {
  draft: ChannelDraft;
  error: string;
  onChangeProvider: (provider: NotificationProvider) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  pending: boolean;
  provider: NotificationProvider;
  setDraft: (update: (current: ChannelDraft) => ChannelDraft) => void;
}) {
  return <DialogFrame
    className="notificationDialog"
    closeDisabled={pending}
    dirty={channelDraftTouched(provider, draft)}
    discardDescription="입력한 연결 정보는 저장되지 않습니다."
    onClose={onClose}
    title="알림 추가"
  >
    <form className="notificationChannelForm" onSubmit={onSubmit}>
      <FormField label="전송 수단">{(controlId) => <select className="formControl" id={controlId} onChange={(event) => onChangeProvider(event.target.value as NotificationProvider)} value={provider}>
        {providerOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>}</FormField>
      <ConnectionFields draft={draft} provider={provider} setDraft={setDraft} />
      {error && <Notice state="error">{error}</Notice>}
      <div className="notificationDialogActions is-end">
        <ActionButton variant="primary" disabled={!channelDraftIsComplete(provider, draft)} loading={pending} loadingLabel="추가 중" type="submit">
          <FontAwesomeIcon icon={faPlus} />추가
        </ActionButton>
      </div>
    </form>
  </DialogFrame>;
}
