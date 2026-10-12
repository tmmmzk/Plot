import { faArrowUpRightFromSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type ChangeEvent, type FormEvent } from "react";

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
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";

function ConnectionFields({ draft, provider, setDraft }: {
  draft: ChannelDraft;
  provider: NotificationProvider;
  setDraft: (update: (current: ChannelDraft) => ChannelDraft) => void;
}) {
  const configuration = providerConnectionConfigurations[provider];
  const change = (key: string) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = event.target.value;
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const rowClassName = (length: number) => [notificationStyles.connectionFields, length === 1 ? notificationStyles.singleField : length === 3 ? notificationStyles.threeFields : ""].filter(Boolean).join(" ");
  return <div className={notificationStyles.emailFields}>
    {configuration.rows.map((row, rowIndex) => <div className={rowClassName(row.length)} key={rowIndex}>
      {row.map((field) => <FormField label={field.label} key={field.key}>{(controlId) => field.options
        ? <select className="formControl" id={controlId} onChange={change(field.key)} value={draft[field.key]}>
          {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        : <input
          autoComplete={field.autoComplete ?? (field.type === "password" ? "new-password" : undefined)}
          className="formControl"
          id={controlId}
          max={field.max}
          min={field.min}
          onChange={change(field.key)}
          placeholder={field.placeholder}
          type={field.type ?? "text"}
          value={draft[field.key]}
        />}</FormField>)}
    </div>)}
    <a className={settingsStyles.helpLink} href={configuration.setupUrl} rel="noreferrer" target="_blank">
      설정 방법 <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
    </a>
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
    className={notificationStyles.dialog}
    closeDisabled={pending}
    dirty={channelDraftTouched(provider, draft)}
    discardDescription="입력한 연결 정보는 저장되지 않습니다."
    onClose={onClose}
    title="알림 추가"
  >
    <form className={notificationStyles.channelForm} onSubmit={onSubmit}>
      <FormField label="전송 수단">{(controlId) => <select className="formControl" id={controlId} onChange={(event) => onChangeProvider(event.target.value as NotificationProvider)} value={provider}>
        {providerOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>}</FormField>
      <ConnectionFields draft={draft} provider={provider} setDraft={setDraft} />
      {error && <Notice state="error">{error}</Notice>}
      <div className={[notificationStyles.dialogActions, notificationStyles["is-end"]].filter(Boolean).join(" ")}>
        <ActionButton variant="primary" disabled={!channelDraftIsComplete(provider, draft)} loading={pending} loadingLabel="추가 중" type="submit">
          <FontAwesomeIcon icon={faPlus} />추가
        </ActionButton>
      </div>
    </form>
  </DialogFrame>;
}
