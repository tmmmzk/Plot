import { useT } from "../../i18n";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  createCalendarSubscription,
  deleteCalendarSubscription,
  downloadCalendarMonth,
  getCalendarSubscription,
  rotateCalendarSubscription
} from "../../api/calendarSubscription";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, CopyableLinkField, Description, LoadError, LoadingSpinner, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { queryKeys } from "../../lib/queryKeys";
import styles from "./calendar.module.css";

export function CalendarSubscriptionDialog({ end, onClose, start }: {
  end: string;
  onClose: () => void;
  start: string;
}) {
  const t = useT();
  const client = useQueryClient();
  const { showToast } = useToast();
  const [confirmation, setConfirmation] = useState<"rotate" | "delete" | null>(null);
  const subscription = useQuery({
    queryKey: queryKeys.releaseEvents.subscription,
    queryFn: getCalendarSubscription
  });
  // A read of the subscription already on its way left before a change, so it is dropped rather than let land over the
  // answer with an address that no longer works.
  const dropEarlierRead = () => client.cancelQueries({ queryKey: queryKeys.releaseEvents.subscription });
  const create = useMutation({
    mutationFn: createCalendarSubscription,
    onMutate: dropEarlierRead,
    onSuccess: (result) => client.setQueryData(queryKeys.releaseEvents.subscription, result)
  });
  const rotate = useMutation({
    mutationFn: rotateCalendarSubscription,
    onMutate: dropEarlierRead,
    onSuccess: (result) => {
      client.setQueryData(queryKeys.releaseEvents.subscription, result);
      setConfirmation(null);
      showToast(t("calendar.subscription.rotated"));
    }
  });
  const remove = useMutation({
    mutationFn: deleteCalendarSubscription,
    onMutate: dropEarlierRead,
    onSuccess: () => {
      client.setQueryData(queryKeys.releaseEvents.subscription, { url: null });
      setConfirmation(null);
    }
  });
  const download = useMutation({
    mutationFn: () => downloadCalendarMonth(start, end),
    onSuccess: () => showToast(t("calendar.subscription.downloaded"))
  });
  const busy = create.isPending || rotate.isPending || remove.isPending || download.isPending;
  // A failed attempt's error belongs to that attempt, not to the next time the question opens.
  const ask = (next: "rotate" | "delete" | null) => {
    rotate.reset();
    remove.reset();
    setConfirmation(next);
  };
  const error = create.error || download.error;
  const url = subscription.data?.url;

  return <DialogFrame
    className={styles.subscriptionDialog}
    closeDisabled={busy}
    onClose={onClose}
    question={confirmation ? {
      confirmLabel: confirmation === "rotate" ? t("calendar.subscription.rotate") : t("calendar.subscription.remove"),
      description: confirmation === "rotate"
        ? t("calendar.subscription.rotateDescription")
        : t("calendar.subscription.removeDescription"),
      error: confirmation === "rotate" ? rotate.error?.message : remove.error?.message,
      loading: busy,
      onCancel: () => ask(null),
      onConfirm: () => confirmation === "rotate" ? rotate.mutate() : remove.mutate(),
      title: confirmation === "rotate" ? t("calendar.subscription.rotate") : t("calendar.subscription.remove")
    } : null}
    title={t("calendar.subscription.title")}
  >
    <div className={styles.subscriptionContent}>
      {subscription.isLoading && <LoadingSpinner label={t("calendar.subscription.loading")} />}
      {subscription.error && <LoadError disabled={subscription.isFetching} message={subscription.error.message} onRetry={() => void subscription.refetch()} />}
      {error && <Notice state="error">{error.message}</Notice>}
      {url && <CopyableLinkField
        copyErrorMessage={t("calendar.subscription.copyFailed")}
        disabled={busy}
        label={t("calendar.subscription.url")}
        onCopied={() => showToast(t("calendar.subscription.copied"))}
        value={url}
      />}
      <div className={styles.subscriptionActions}>
        {url && <ActionButton className={styles.subscriptionRemove} disabled={busy} onClick={() => ask("delete")} variant="danger">{t("calendar.subscription.remove")}</ActionButton>}
        <ActionButton aria-label={t("calendar.subscription.downloadLabel", { month: start.slice(0, 7) })} disabled={busy} loading={download.isPending} onClick={() => download.mutate()}>{t("calendar.subscription.download")}</ActionButton>
        {subscription.data && (url
          ? <ActionButton disabled={busy} onClick={() => ask("rotate")}>{t("calendar.subscription.rotate")}</ActionButton>
          : <ActionButton disabled={busy} loading={create.isPending} onClick={() => create.mutate()} variant="primary">{t("calendar.subscription.create")}</ActionButton>)}
      </div>
      {url && <Description className={styles.subscriptionHelp}>{t("calendar.subscription.helpBeforeGoogle")}<a href="https://support.google.com/calendar/answer/37100?hl=ko" rel="noreferrer" target="_blank">Google Calendar<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>{t("calendar.subscription.helpBeforeApple")}<a href="https://support.apple.com/ko-kr/102301" rel="noreferrer" target="_blank">Apple Calendar<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>{t("calendar.subscription.helpBeforeOutlook")}<a href="https://support.microsoft.com/en-us/outlook/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web" rel="noreferrer" target="_blank">Outlook<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>{t("calendar.subscription.helpAfterOutlook")}</Description>}
    </div>
  </DialogFrame>;
}
