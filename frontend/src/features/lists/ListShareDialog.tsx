import { faCheck, faCopy, faShareNodes } from "@fortawesome/free-solid-svg-icons";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { setListSharing } from "../../api/lists";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, FormField, IconButton, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import type { MediaList } from "../../types/lists";

export function ListShareDialog({ list, onUpdated, onClose }: {
  list: MediaList;
  onUpdated: (list: MediaList) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [confirmingStop, setConfirmingStop] = useState(false);
  const [nativeSharing, setNativeSharing] = useState(false);
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => setListSharing(list.id, enabled),
    onSuccess: (updated) => {
      onUpdated(updated);
      setCopied(false);
      setCopyError("");
      setConfirmingStop(false);
    }
  });
  const url = list.share_path ? new URL(list.share_path, window.location.origin).href : "";

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setCopyError("");
    } catch {
      setCopyError("자동으로 복사하지 못했습니다. 위 링크를 선택해 복사해 주세요.");
    }
  };

  const share = async () => {
    if (!navigator.share) return;
    setNativeSharing(true);
    try {
      await navigator.share({
        title: list.title,
        text: list.description || undefined,
        url
      });
      setCopyError("");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setCopyError("공유 창을 열지 못했습니다. 링크를 복사해 공유해 주세요.");
      }
    } finally {
      setNativeSharing(false);
    }
  };

  return <DialogFrame
    backLabel="공유 설정으로 돌아가기"
    className={`listShareDialog${confirmingStop ? " destructiveActionDialog" : ""}`}
    closeDisabled={mutation.isPending}
    onBack={confirmingStop ? () => setConfirmingStop(false) : undefined}
    onClose={onClose}
    title={confirmingStop ? "공유 중단" : "리스트 공유"}
  >
    {confirmingStop ? <DestructiveActionConfirm
      confirmLabel="공유 중단"
      description="기존 링크는 즉시 만료되며, 다시 공유해도 같은 링크를 사용할 수 없습니다."
      error={mutation.error?.message}
      loading={mutation.isPending}
      loadingLabel="중단 중"
      onCancel={() => setConfirmingStop(false)}
      onConfirm={() => mutation.mutate(false)}
      subject={list.title}
    /> : <div className="listShareContent" key={url ? "shared" : "private"}>
      <p className="settingsDescription listDescription">{url
        ? "링크를 가진 사람은 로그인 없이 이 리스트를 볼 수 있습니다."
        : "공유 링크를 만들면 제목, 설명과 작품 목록이 공개됩니다."}</p>
      {url && <FormField label="공유 링크">{(id) => <div className="listShareLinkControl">
        <input
          className="formControl"
          id={id}
          readOnly
          value={url}
          onFocus={(event) => event.currentTarget.select()}
        />
        <IconButton
          className={`listShareCopyButton${copied ? " isCopied" : ""}`}
          disabled={mutation.isPending}
          label={copied ? "링크 복사됨" : "공유 링크 복사"}
          onClick={() => void copy()}
        >
          <FontAwesomeIcon
            className="listShareCopyIcon"
            icon={copied ? faCheck : faCopy}
            key={copied ? "copied" : "copy"}
          />
        </IconButton>
      </div>}</FormField>}
      {mutation.error && <Notice state="error">{mutation.error.message}</Notice>}
      {copyError && <Notice state="error">{copyError}</Notice>}
      <div className="listShareActions">
        {url ? <>
          {typeof navigator.share === "function" && <ActionButton
            className="listShareNativeButton"
            loading={nativeSharing}
            loadingLabel="공유 중"
            disabled={mutation.isPending}
            onClick={() => void share()}
          >
            <FontAwesomeIcon icon={faShareNodes} /> 기기로 공유
          </ActionButton>}
          <ActionButton className="listShareTrailingAction" disabled={mutation.isPending} onClick={() => setConfirmingStop(true)} variant="danger">공유 중단</ActionButton>
          <ActionButton data-dialog-close disabled={mutation.isPending}>완료</ActionButton>
        </> : <>
          <ActionButton className="listShareTrailingAction" data-dialog-close disabled={mutation.isPending}>취소</ActionButton>
          <ActionButton variant="primary" loading={mutation.isPending} loadingLabel="만드는 중" onClick={() => mutation.mutate(true)}>공유 링크 만들기</ActionButton>
        </>}
      </div>
    </div>}
  </DialogFrame>;
}
