import { getArtworkLabel } from "../../lib/mediaDefinitions";
import { useT } from "../../i18n";
import { ArtworkOption } from "../../components/artwork/ArtworkOption";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { deleteItemArtwork, updateItemBackdropFocus, uploadItemArtwork } from "../../api/library";
import { ArtworkCropStage } from "../../components/artwork/ArtworkCropStage";
import { ArtworkFocusStage } from "../../components/artwork/ArtworkFocusStage";
import { useArtworkFocusDraft } from "../../components/artwork/useArtworkFocusDraft";
import { useObjectUrl } from "../../components/artwork/imageProcessing";
import {
  artworkFocusCoordinate,
  artworkSelectionError,
  defaultArtworkFocus,
  type ArtworkFocus
} from "../../lib/artwork";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Notice } from "../../components/ui";
import { applyItemChange } from "../../lib/trackingCache";
import { PartialSaveError, runOrderedSave, type SaveStep } from "../../lib/orderedSave";
import { queryKeys } from "../../lib/queryKeys";
import type { ItemChange, MediaItem } from "../../types/library";
import styles from "./MediaArtworkDialog.module.css";
import { DialogActions } from "../../components/dialog/DialogActions";

type ArtworkKind = "poster" | "backdrop";
type CropTarget = { file: File; kind: ArtworkKind };
type FocusTarget = { file?: File; imageUrl?: string; initialFocus: ArtworkFocus };
type EditorStage =
  | { kind: "select" }
  | { kind: "crop"; target: CropTarget }
  | { kind: "focus"; target: FocusTarget; previous?: CropTarget };
type ArtworkUpdate =
  | { kind: "keep" }
  | { kind: "remove" }
  | { kind: "replace"; file: File; focus?: ArtworkFocus }
  | { kind: "focus"; focus: ArtworkFocus };

export function MediaArtworkDialog({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [stage, setStage] = useState<EditorStage>({ kind: "select" });
  const focusTarget = stage.kind === "focus" ? stage.target : undefined;
  const focusDraft = useArtworkFocusDraft(focusTarget);
  const [posterUpdate, setPosterUpdate] = useState<ArtworkUpdate>({ kind: "keep" });
  const [backdropUpdate, setBackdropUpdate] = useState<ArtworkUpdate>({ kind: "keep" });
  const [selectionError, setSelectionError] = useState("");
  const [cropProcessing, setCropProcessing] = useState(false);
  const posterReplacementUrl = useObjectUrl(posterUpdate.kind === "replace" ? posterUpdate.file : undefined);
  const backdropReplacementUrl = useObjectUrl(backdropUpdate.kind === "replace" ? backdropUpdate.file : undefined);

  const saveMutation = useMutation({
    mutationFn: async () => {
      // Each step answers with the work and its library rows; the last answer is the current one.
      const steps: SaveStep<ItemChange | null, ArtworkKind>[] = [];
      if (posterUpdate.kind === "replace") {
        steps.push({ key: "poster", run: () => uploadItemArtwork(item.id, "poster", posterUpdate.file) });
      } else if (posterUpdate.kind === "remove") {
        steps.push({ key: "poster", run: () => deleteItemArtwork(item.id, "poster") });
      }
      if (backdropUpdate.kind === "replace") {
        steps.push({ key: "backdrop", run: () => uploadItemArtwork(item.id, "backdrop", backdropUpdate.file, backdropUpdate.focus) });
      } else if (backdropUpdate.kind === "remove") {
        steps.push({ key: "backdrop", run: () => deleteItemArtwork(item.id, "backdrop") });
      } else if (backdropUpdate.kind === "focus") {
        steps.push({ key: "backdrop", run: () => updateItemBackdropFocus(item.id, backdropUpdate.focus) });
      }
      return runOrderedSave<ItemChange | null, ArtworkKind>(null, steps);
    },
    onSuccess: ({ value: change }) => {
      if (change) void applyItemChange(queryClient, change);
      showToast(t("detail.artwork.saved"));
      onClose();
    },
    onError: (error) => {
      if (error instanceof PartialSaveError) {
        if (error.savedValue) void applyItemChange(queryClient, error.savedValue as ItemChange);
        if (error.completedSteps.includes("poster")) setPosterUpdate({ kind: "keep" });
        if (error.completedSteps.includes("backdrop")) setBackdropUpdate({ kind: "keep" });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.library.item(item.id) });
    }
  });

  const selectFile = (kind: ArtworkKind, file?: File) => {
    if (!file) return;
    setSelectionError("");
    saveMutation.reset();
    const validationError = artworkSelectionError(file);
    if (validationError) {
      setSelectionError(validationError);
      return;
    }
    setStage({ kind: "crop", target: { file, kind } });
  };

  const cancelAdjustment = () => setStage({ kind: "select" });
  const goBack = () => {
    if (stage.kind === "focus" && stage.previous) setStage({ kind: "crop", target: stage.previous });
    else setStage({ kind: "select" });
  };
  const currentBackdropFocus: ArtworkFocus = backdropUpdate.kind === "focus"
    ? backdropUpdate.focus
    : backdropUpdate.kind === "replace" && backdropUpdate.focus
      ? backdropUpdate.focus
      : backdropUpdate.kind === "remove"
        ? defaultArtworkFocus
      : {
          x: artworkFocusCoordinate(item.images.backdrop.focus.x),
          y: artworkFocusCoordinate(item.images.backdrop.focus.y)
        };
  const adjustExistingBackdrop = () => {
    setStage({
      kind: "focus",
      target: backdropUpdate.kind === "replace"
        ? { file: backdropUpdate.file, initialFocus: currentBackdropFocus }
        : { imageUrl: item.images.backdrop.url, initialFocus: currentBackdropFocus }
    });
  };
  const applyBackdropFocus = async (focus: ArtworkFocus) => {
    if (stage.kind !== "focus") return;
    setBackdropUpdate(stage.target.file
      ? { kind: "replace", file: stage.target.file, focus }
      : { kind: "focus", focus });
    setStage({ kind: "select" });
  };
  const posterUrl = posterUpdate.kind === "replace"
    ? posterReplacementUrl
    : posterUpdate.kind === "remove" ? item.images.poster.default_url : item.images.poster.url;
  const backdropUrl = backdropUpdate.kind === "replace"
    ? backdropReplacementUrl
    : backdropUpdate.kind === "remove" ? item.images.backdrop.default_url : item.images.backdrop.url;
  const posterCustom = posterUpdate.kind === "replace"
    || posterUpdate.kind === "keep" && item.images.poster.custom;
  const backdropCustom = backdropUpdate.kind === "replace"
    || backdropUpdate.kind === "focus"
    || backdropUpdate.kind === "keep" && item.images.backdrop.custom;
  const changed = posterUpdate.kind !== "keep" || backdropUpdate.kind !== "keep";
  // Unlike `changed`, closing also loses input not applied yet: a file being cropped or placed, or a
  // moved position.
  const posterUnsaved = posterUpdate.kind !== "keep"
    || (stage.kind === "crop" && stage.target.kind === "poster");
  const backdropUnsaved = backdropUpdate.kind !== "keep"
    || (stage.kind === "crop" && stage.target.kind === "backdrop")
    || Boolean(focusTarget?.file)
    || focusDraft.moved;
  const unsavedLabels = [
    posterUnsaved && getArtworkLabel(t, "poster"),
    backdropUnsaved && getArtworkLabel(t, "backdrop")
  ].filter(Boolean);
  const busy = cropProcessing || saveMutation.isPending;
  const title = stage.kind === "focus"
    ? t("detail.artwork.adjustBackdrop")
    : stage.kind === "crop" ? t("detail.artwork.crop", { label: getArtworkLabel(t, stage.target.kind) }) : t("detail.artwork.change");

  return (
    <DialogFrame
      closeDisabled={busy}
      dirty={posterUnsaved || backdropUnsaved}
      discardDescription={t("detail.artwork.unsaved", { labels: unsavedLabels.join("·") })}
      onBack={stage.kind !== "select" ? goBack : undefined}
      onClose={onClose}
      stage={stage.kind}
      title={title}
    >
      {stage.kind === "focus" ? (
        <ArtworkFocusStage
          busy={false}
          file={stage.target.file}
          imageUrl={stage.target.imageUrl}
          initialFocus={stage.target.initialFocus}
          saveLabel={t("detail.artwork.apply")}
          onCancel={cancelAdjustment}
          onFocusChange={focusDraft.report}
          onSave={applyBackdropFocus}
        />
      ) : stage.kind === "crop" ? (
        <ArtworkCropStage
          file={stage.target.file}
          kind={stage.target.kind}
          saveLabel={stage.target.kind === "backdrop" ? t("common.pagination.next") : t("detail.artwork.apply")}
          saving={false}
          savingLabel={stage.target.kind === "backdrop" ? t("detail.artwork.preparing") : undefined}
          onProcessingChange={setCropProcessing}
          onCancel={cancelAdjustment}
          onSave={async (file) => {
            if (stage.target.kind === "backdrop") {
              setStage({ kind: "focus", target: { file, initialFocus: defaultArtworkFocus }, previous: stage.target });
              return;
            }
            setPosterUpdate({ kind: "replace", file });
            setStage({ kind: "select" });
          }}
        />
      ) : (
        <>
          <div className={styles.grid}>
            <ArtworkOption
              custom={posterCustom}
              imageUrl={posterUrl}
              kind="poster"
              resetting={false}
              disabled={busy}
              onReset={() => setPosterUpdate({ kind: "remove" })}
              onSelect={(file) => selectFile("poster", file)}
            />
            <ArtworkOption
              custom={backdropCustom}
              imageUrl={backdropUrl}
              kind="backdrop"
              resetting={false}
              disabled={busy}
              focus={currentBackdropFocus}
              onAdjustFocus={adjustExistingBackdrop}
              onReset={() => setBackdropUpdate({ kind: "remove" })}
              onSelect={(file) => selectFile("backdrop", file)}
            />
          </div>
          {(selectionError || saveMutation.error) && (
            <Notice state="error">{selectionError || (
              saveMutation.error instanceof PartialSaveError && saveMutation.error.completedSteps.length
                ? t("detail.artwork.partialSave", { error: saveMutation.error.message })
                : saveMutation.error?.message
            )}</Notice>
          )}
          <DialogActions>
            <ActionButton
              disabled={busy || !changed}
              loading={saveMutation.isPending}
              loadingLabel={t("common.artworkFocusStage.saving")}
              onClick={() => saveMutation.mutate()}
              variant="primary"
            >
              {t("detail.artwork.save")}</ActionButton>
          </DialogActions>
        </>
      )}
    </DialogFrame>
  );
}
