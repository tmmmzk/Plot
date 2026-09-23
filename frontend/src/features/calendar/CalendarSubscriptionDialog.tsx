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
import { ActionButton, FormField, LoadingSpinner, Notice } from "../../components/ui";
import { queryKeys } from "../../lib/queryKeys";

export function CalendarSubscriptionDialog({ end, onClose, start }: {
  end: string;
  onClose: () => void;
  start: string;
}) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const [confirmation, setConfirmation] = useState<"rotate" | "delete" | null>(null);
  const [copyError, setCopyError] = useState("");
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
      setCopyError("");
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
      showToast("구독 주소를 해제했습니다");
    }
  });
  const download = useMutation({
    mutationFn: () => downloadCalendarMonth(start, end),
    onSuccess: () => showToast(".ics 파일을 다운로드했습니다")
  });
  const busy = create.isPending || rotate.isPending || remove.isPending || download.isPending;
  const error = create.error || rotate.error || remove.error || download.error || subscription.error;
  const url = subscription.data?.url;

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopyError("");
      showToast("구독 주소를 복사했습니다");
    } catch {
      setCopyError("주소를 복사하지 못했습니다. 입력란의 주소를 직접 복사해 주세요.");
    }
  };

  return <DialogFrame className="calendarSubscriptionDialog" closeDisabled={busy} onClose={onClose} title="외부 캘린더 연결">
    <div className="calendarSubscriptionContent">
      <p>추적 중인 작품 일정을 다른 캘린더에서 볼 수 있습니다.</p>
      {subscription.isLoading && <LoadingSpinner label="구독 정보 불러오는 중" />}
      {error && <Notice state="error">{error.message}</Notice>}
      {copyError && <Notice state="error">{copyError}</Notice>}
      {subscription.data && <>
        {url ? <>
          <FormField label="구독 주소">{(id) => <textarea
            className="formControl calendarSubscriptionUrl"
            id={id}
            onFocus={(event) => event.currentTarget.select()}
            readOnly
            rows={3}
            value={url}
          />}</FormField>
          <p>이 주소를 아는 사람은 작품 일정을 볼 수 있습니다.</p>
          <div className="calendarSubscriptionActions">
            <ActionButton disabled={busy} onClick={() => void copy()}>주소 복사</ActionButton>
            <ActionButton disabled={busy} onClick={() => setConfirmation("rotate")}>주소 재발급</ActionButton>
            <ActionButton disabled={busy} onClick={() => setConfirmation("delete")} variant="danger">구독 해제</ActionButton>
          </div>
          {confirmation && <div className="calendarSubscriptionConfirm">
            <p>{confirmation === "rotate"
              ? "기존 주소는 즉시 만료됩니다. 외부 캘린더에 새 주소를 다시 등록해야 합니다."
              : "구독 주소가 즉시 만료됩니다. 외부 캘린더에 이미 저장된 일정은 직접 삭제해야 합니다."}</p>
            <div className="calendarSubscriptionActions">
              <ActionButton disabled={busy} onClick={() => setConfirmation(null)}>취소</ActionButton>
              <ActionButton
                disabled={busy}
                loading={busy}
                onClick={() => confirmation === "rotate" ? rotate.mutate() : remove.mutate()}
                variant={confirmation === "delete" ? "danger" : "primary"}
              >{confirmation === "rotate" ? "새 주소 발급" : "구독 해제"}</ActionButton>
            </div>
          </div>}
          <p className="calendarSubscriptionHelp">주소를 복사해 <a href="https://support.google.com/calendar/answer/37100?hl=ko" rel="noreferrer" target="_blank">Google Calendar</a>의 ‘URL로 추가’, <a href="https://support.apple.com/ko-kr/102301" rel="noreferrer" target="_blank">Apple Calendar</a>의 ‘캘린더 구독’, 또는 <a href="https://support.microsoft.com/en-us/outlook/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web" rel="noreferrer" target="_blank">Outlook</a>의 ‘웹에서 구독’에 붙여 넣으세요.</p>
        </> : <ActionButton disabled={busy} loading={create.isPending} onClick={() => create.mutate()} variant="primary">구독 주소 만들기</ActionButton>}
      </>}
      <p>일정 변경은 캘린더 앱의 갱신 주기에 따라 반영됩니다.</p>
      <div className="calendarSubscriptionDownload">
        <ActionButton disabled={busy} loading={download.isPending} onClick={() => download.mutate()}>이번 달 .ics 다운로드</ActionButton>
        <p>파일로 가져온 일정은 자동으로 갱신되지 않습니다.</p>
      </div>
    </div>
  </DialogFrame>;
}
