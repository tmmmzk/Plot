import { faArrowUpRightFromSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type ChangeEvent, type FormEvent } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormError, FormField, Select, TextInput } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import type { NotificationProvider } from "../../types/notifications";
import {
  channelDraftIsComplete,
  channelDraftTouched,
  providerConnectionConfigurations,
  providerOptions,
  type ChannelDraft
} from "./notificationConfig";
import { cx } from "../../lib/cx";
import { passwordManagerIgnore } from "../../lib/passwordManagers";
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";

export function ConnectionFields({ draft, droppedSecrets, keptSecrets, provider, setDraft }: {
  draft: ChannelDraft;
  /** Stored secrets an edit no longer uses, said in the placeholder so saying it never moves the form. */
  droppedSecrets?: Set<string>;
  /** Secrets already stored, which stay as they are while their field is blank. */
  keptSecrets?: Set<string>;
  provider: NotificationProvider;
  setDraft: (update: (current: ChannelDraft) => ChannelDraft) => void;
}) {
  const configuration = providerConnectionConfigurations[provider];
  const change = (key: string) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = event.target.value;
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const rowClassName = (length: number) => cx(notificationStyles.connectionFields, length === 1 ? notificationStyles.singleField : length === 3 ? notificationStyles.threeFields : "");
  return <div className={notificationStyles.emailFields}>
    {configuration.rows.map((row, rowIndex) => <div className={rowClassName(row.length)} key={rowIndex}>
      {row.map((field) => <FormField label={field.label} key={field.key}>{(controlId) => field.options
        ? <Select id={controlId} onChange={change(field.key)} value={draft[field.key]}>
          {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
        : <TextInput
          autoComplete={field.type === "password" ? "off" : undefined}
          id={controlId}
          {...(field.type === "password" ? passwordManagerIgnore : {})}
          max={field.max}
          min={field.min}
          onChange={change(field.key)}
          placeholder={droppedSecrets?.has(field.key) ? "주소가 변경되어 기존 값이 삭제됩니다" : keptSecrets?.has(field.key) ? "••••••••" : field.placeholder}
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
      <FormField label="전송 수단">{(controlId) => <Select id={controlId} onChange={(event) => onChangeProvider(event.target.value as NotificationProvider)} value={provider}>
        {providerOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>}</FormField>
      <ConnectionFields draft={draft} provider={provider} setDraft={setDraft} />
      <FormError message={error} />
      <div className={cx(notificationStyles.dialogActions, notificationStyles["is-end"])}>
        <ActionButton variant="primary" disabled={!channelDraftIsComplete(provider, draft)} loading={pending} loadingLabel="추가 중" type="submit">
          <FontAwesomeIcon icon={faPlus} />추가
        </ActionButton>
      </div>
    </form>
  </DialogFrame>;
}
