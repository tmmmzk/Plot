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
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, CopyableLinkField, LoadingSpinner, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { queryKeys } from "../../lib/queryKeys";

export function CalendarSubscriptionDialog({ end, onClose, start }: {
  end: string;
  onClose: () => void;
  start: string;
}) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const [confirmation, setConfirmation] = useState<"rotate" | "delete" | null>(null);
  const subscription = useQuery({
    queryKey: queryKeys.releaseEvents.subscription,
    queryFn: getCalendarSubscription
  });
  const create = useMutation({
    mutationFn: createCalendarSubscription,
    onSuccess: (result) => client.setQueryData(queryKeys.releaseEvents.subscription, result)
  });
  const rotate = useMutation({
    mutationFn: rotateCalendarSubscription,
    onSuccess: (result) => {
      client.setQueryData(queryKeys.releaseEvents.subscription, result);
      setConfirmation(null);
      showToast("새 주소가 발급되었습니다. 외부 캘린더에 새 주소를 등록해 주세요.");
    }
  });
  const remove = useMutation({
    mutationFn: deleteCalendarSubscription,
    onSuccess: () => {
      client.setQueryData(queryKeys.releaseEvents.subscription, {
        enabled: false, url: null, created_at: null, rotated_at: null
      });
      setConfirmation(null);
      showToast("구독 주소를 삭제했습니다");
    }
  });
  const download = useMutation({
    mutationFn: () => downloadCalendarMonth(start, end),
    onSuccess: () => showToast(".ics 파일을 다운로드했습니다")
  });
  const busy = create.isPending || rotate.isPending || remove.isPending || download.isPending;
  const error = create.error || download.error || subscription.error;
  const url = subscription.data?.url;

  return <DialogFrame
    backLabel="외부 캘린더 연결로 돌아가기"
    className={confirmation ? "destructiveActionDialog" : "calendarSubscriptionDialog"}
    closeDisabled={busy}
    onBack={confirmation ? () => setConfirmation(null) : undefined}
    onClose={onClose}
    title={confirmation === "rotate" ? "주소 재발급" : confirmation === "delete" ? "구독 주소 삭제" : "외부 캘린더 연결"}
  >
    {confirmation ? <DestructiveActionConfirm
      confirmLabel={confirmation === "rotate" ? "새 주소 발급" : "구독 주소 삭제"}
      description={confirmation === "rotate"
        ? "기존 주소는 즉시 만료됩니다. 외부 캘린더에 새 주소를 다시 등록해야 합니다."
        : "구독 주소가 즉시 만료됩니다. 외부 캘린더에 이미 저장된 일정은 직접 삭제해야 합니다."}
      error={confirmation === "rotate" ? rotate.error?.message : remove.error?.message}
      loading={busy}
      onCancel={() => setConfirmation(null)}
      onConfirm={() => confirmation === "rotate" ? rotate.mutate() : remove.mutate()}
    /> : <div className="calendarSubscriptionContent">
      {subscription.isLoading && <LoadingSpinner label="구독 정보 불러오는 중" />}
      {error && <Notice state="error">{error.message}</Notice>}
      {url && <CopyableLinkField
        copyErrorMessage="주소를 복사하지 못했습니다. 입력란의 주소를 직접 복사해 주세요."
        disabled={busy}
        label="구독 주소"
        onCopied={() => showToast("구독 주소를 복사했습니다")}
        value={url}
      />}
      <div className="calendarSubscriptionActions">
        {url && <ActionButton className="calendarSubscriptionRemove" disabled={busy} onClick={() => setConfirmation("delete")} variant="danger">구독 주소 삭제</ActionButton>}
        <ActionButton aria-label={`${start.slice(0, 7)} .ics 다운로드`} disabled={busy} loading={download.isPending} onClick={() => download.mutate()}>다운로드</ActionButton>
        {subscription.data && (url
          ? <ActionButton disabled={busy} onClick={() => setConfirmation("rotate")}>주소 재발급</ActionButton>
          : <ActionButton disabled={busy} loading={create.isPending} onClick={() => create.mutate()} variant="primary">구독 주소 만들기</ActionButton>)}
      </div>
      {url && <p className="settingsDescription calendarSubscriptionHelp">
        주소를 복사해 <a href="https://support.google.com/calendar/answer/37100?hl=ko" rel="noreferrer" target="_blank">Google Calendar<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>의 ‘URL로 추가’, <a href="https://support.apple.com/ko-kr/102301" rel="noreferrer" target="_blank">Apple Calendar<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>의 ‘캘린더 구독’, 또는 <a href="https://support.microsoft.com/en-us/outlook/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web" rel="noreferrer" target="_blank">Outlook<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>의 ‘웹에서 구독’에 붙여 넣으세요.
      </p>}
    </div>}
  </DialogFrame>;
}
