import { useT } from "../../i18n";
import { faShareNodes } from "@fortawesome/free-solid-svg-icons";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { setListSharing } from "../../api/lists";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { ActionButton, CopyableLinkField, Description, Notice } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import type { MediaList } from "../../types/lists";
import styles from "./lists.module.css";

export function ListShareDialog({ list, onUpdated, onClose }: {
  list: MediaList;
  onUpdated: (list: MediaList) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [shareError, setShareError] = useState("");
  const [confirmingStop, setConfirmingStop] = useState(false);
  const [nativeSharing, setNativeSharing] = useState(false);
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => setListSharing(list.id, enabled),
    onSuccess: (updated) => {
      onUpdated(updated);
      setShareError("");
      setConfirmingStop(false);
    }
  });
  const url = list.share_path ? new URL(list.share_path, window.location.origin).href : "";

  const share = async () => {
    if (!navigator.share) return;
    setNativeSharing(true);
    try {
      await navigator.share({
        title: list.title,
        text: list.description || undefined,
        url
      });
      setShareError("");
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setShareError(t("lists.share.failed"));
      }
    } finally {
      setNativeSharing(false);
    }
  };

  return <DialogFrame
    className={styles.shareDialog}
    closeDisabled={mutation.isPending}
    onClose={onClose}
    question={confirmingStop ? {
      confirmLabel: t("lists.share.stop"),
      description: t("lists.share.stopDescription"),
      error: mutation.error?.message,
      loading: mutation.isPending,
      loadingLabel: t("lists.share.stopping"),
      onCancel: () => {
        mutation.reset();
        setConfirmingStop(false);
      },
      onConfirm: () => mutation.mutate(false),
      subject: list.title,
      title: t("lists.share.stop")
    } : null}
    title={t("lists.share.title")}
  >
    <div className={styles.shareContent} key={url ? "shared" : "private"}>
      <Description className={styles.description}>{url
        ? t("lists.share.activeDescription")
        : t("lists.share.inactiveDescription")}</Description>
      {url && <CopyableLinkField
        disabled={mutation.isPending}
        label={t("lists.share.link")}
        onCopied={() => setShareError("")}
        value={url}
      />}
      {mutation.error && !confirmingStop && <Notice state="error">{mutation.error.message}</Notice>}
      {shareError && <Notice state="error">{shareError}</Notice>}
      <div className={styles.shareActions}>
        {url ? <>
          {typeof navigator.share === "function" && <ActionButton
            loading={nativeSharing}
            loadingLabel={t("lists.share.sharing")}
            disabled={mutation.isPending}
            onClick={() => void share()}
          >
            <FontAwesomeIcon icon={faShareNodes} /> {t("lists.share.device")}
          </ActionButton>}
          <div className={styles.shareActionGroup}>
            <ActionButton disabled={mutation.isPending} onClick={() => { mutation.reset(); setConfirmingStop(true); }} variant="danger">{t("lists.share.stop")}</ActionButton>
            <ActionButton data-dialog-close disabled={mutation.isPending}>{t("lists.share.done")}</ActionButton>
          </div>
        </> : (
          <ActionButton className={styles.shareTrailingAction} variant="primary" loading={mutation.isPending} loadingLabel={t("lists.share.creating")} onClick={() => mutation.mutate(true)}>{t("lists.share.create")}</ActionButton>
        )}
      </div>
    </div>
  </DialogFrame>;
}
