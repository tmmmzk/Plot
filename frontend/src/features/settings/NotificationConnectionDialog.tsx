import { faArrowUpRightFromSquare, faPlus } from "@fortawesome/free-solid-svg-icons";
import { type ChangeEvent, type FormEvent } from "react";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormError, FormField, SecretInput, Select, TextInput } from "../../components/ui";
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
import settingsStyles from "./settings.module.css";
import notificationStyles from "./notifications.module.css";

export function ConnectionFields({ draft, provider, secrets, setDraft }: {
  draft: ChannelDraft;
  provider: NotificationProvider;
  /** When editing: the stored secrets, which stay while their field is blank (`kept`), are dropped because the
   * address changed, or are cleared with the field's button. */
  secrets?: {
    stored: string[];
    kept: ReadonlySet<string>;
    dropped: ReadonlySet<string>;
    cleared: ReadonlySet<string>;
    setCleared: (key: string, cleared: boolean) => void;
  };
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
        : field.type === "password" ? <SecretInput
          id={controlId}
          onChange={change(field.key)}
          // Only an optional secret can go; a needed one is replaced by typing a new one.
          onRemove={field.optional && secrets?.stored.includes(field.key) ? () => secrets.setCleared(field.key, true) : undefined}
          onRestore={secrets?.cleared.has(field.key) && !secrets.dropped.has(field.key) ? () => secrets.setCleared(field.key, false) : undefined}
          placeholder={field.placeholder}
          removed={secrets?.dropped.has(field.key) || secrets?.cleared.has(field.key)}
          removedPlaceholder={secrets?.dropped.has(field.key) ? "주소가 변경되어 기존 값이 삭제됩니다" : undefined}
          stored={secrets?.kept.has(field.key)}
          value={draft[field.key]}
        /> : <TextInput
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
