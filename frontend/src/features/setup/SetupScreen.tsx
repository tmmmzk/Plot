import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { getPreferences, importUserData, updatePreferences } from "../../api/auth";
import { ActionButton, Notice, SettingsRows, SettingsSelectRow } from "../../components/ui";
import { dateFormatOptions, themeOptions, timeFormatOptions } from "../../lib/preferenceOptions";
import { preferencesMutationScope } from "../../lib/preferences";
import { putChanged } from "../../lib/mutationQueue";
import { queryKeys } from "../../lib/queryKeys";
import { useTheme } from "../../lib/theme";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import type { UserPreferences } from "../../types/preferences";
import { ProviderSettings } from "../settings/ProviderSettings";
import { cx } from "../../lib/cx";
import { type PlainMessageKey, useT } from "../../i18n";
import styles from "./SetupScreen.module.css";

type Step = "welcome" | "import" | "basics" | "providers" | "complete";
type BasicKey = "theme" | "date_format" | "time_format";
function basicDraft(preferences: UserPreferences) {
  return { theme: preferences.theme, date_format: preferences.date_format, time_format: preferences.time_format };
}

function backupFileProblem(file: File): PlainMessageKey | undefined {
  if (file.size > 25 * 1024 * 1024) return "setup.backup.tooLarge";
  if (!file.size) return "setup.backup.empty";
  if (!file.name.toLowerCase().endsWith(".json")) return "setup.backup.notJson";
  return undefined;
}

export function SetupScreen({ isStaff, preferences, onFinish }: {
  isStaff: boolean;
  preferences: UserPreferences;
  onFinish: () => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>("welcome");
  const [draft, setDraft] = useState(() => basicDraft(preferences));
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const [providerBlocked, setProviderBlocked] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const preferencesMutation = useMutation({
    scope: preferencesMutationScope,
    mutationFn: updatePreferences,
    onSuccess: (updated) => putChanged(queryClient, queryKeys.preferences, () => updated)
  });
  const importMutation = useMutation({
    mutationFn: importUserData,
    onSuccess: async () => {
      // A refresh failure must not turn a successful import into a retryable import.
      const [, refreshed] = await Promise.allSettled([
        invalidateTrackingQueries(queryClient),
        getPreferences()
      ]);
      if (refreshed.status === "fulfilled") {
        await putChanged(queryClient, queryKeys.preferences, () => refreshed.value);
        setDraft(basicDraft(refreshed.value));
      } else {
        setFileError(t("setup.backup.preferencesNotRefreshed"));
      }
    }
  });
  const busy = preferencesMutation.isPending || importMutation.isPending;
  useTheme(draft.theme);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const moveTo = (next: Step) => { preferencesMutation.reset(); setStep(next); };
  const complete = async (skip = false) => {
    try {
      await preferencesMutation.mutateAsync({ setup_completed: true });
      if (skip) onFinish();
      else moveTo("complete");
    } catch { /* Show the save error before continuing. */ }
  };
  const saveBasics = async () => {
    try {
      await preferencesMutation.mutateAsync(draft);
      moveTo(isStaff ? "providers" : "import");
    } catch { /* Keep the draft for retry. */ }
  };
  const selectFile = (selected?: File) => {
    if (!selected) return;
    importMutation.reset();
    setFileError("");
    setFile(null);
    const problem = backupFileProblem(selected);
    if (problem) setFileError(t(problem));
    else setFile(selected);
  };
  const descriptions: Partial<Record<Step, string>> = {
    complete: importMutation.isSuccess ? t("setup.importedInLibrary") : undefined
  };
  const basicOptions: Array<{ key: BasicKey; label: string; options: ReadonlyArray<readonly [string, string]> }> = [
    { key: "theme", label: t("setup.theme"), options: themeOptions(t) },
    { key: "date_format", label: t("setup.dateFormat"), options: dateFormatOptions },
    { key: "time_format", label: t("setup.timeFormat"), options: timeFormatOptions(t) }
  ];
  const floatingActions = step !== "welcome" && step !== "complete";

  const actions = (
    <div className={styles.actions}>
          {step === "welcome" && <>
            <ActionButton disabled={busy} onClick={() => void complete(true)} size="compact">{t("setup.skip")}</ActionButton>
            <ActionButton disabled={busy} onClick={() => moveTo("basics")} size="compact" variant="primary">{t("setup.next")}</ActionButton>
          </>}
          {step === "import" && <>
            <ActionButton disabled={busy} onClick={() => moveTo(isStaff ? "providers" : "basics")} size="compact">{t("setup.previous")}</ActionButton>
            <ActionButton disabled={busy || Boolean(file && !importMutation.isSuccess)} onClick={() => void complete()} size="compact" variant="primary">{t("setup.next")}</ActionButton>
          </>}
          {step === "basics" && <>
            <ActionButton disabled={busy} onClick={() => moveTo("welcome")} size="compact">{t("setup.previous")}</ActionButton>
            <ActionButton disabled={busy} onClick={() => void saveBasics()} size="compact" variant="primary">{t("setup.next")}</ActionButton>
          </>}
          {step === "providers" && <>
            <ActionButton disabled={busy || providerBlocked} onClick={() => moveTo("basics")} size="compact">{t("setup.previous")}</ActionButton>
            <ActionButton disabled={busy || providerBlocked} onClick={() => moveTo("import")} size="compact" variant="primary">{t("setup.next")}</ActionButton>
          </>}
          {step === "complete" && <>
            <ActionButton onClick={() => moveTo("import")} size="compact">{t("setup.previous")}</ActionButton>
            <ActionButton onClick={onFinish} size="compact" variant="primary">{t("setup.start")}</ActionButton>
          </>}
    </div>
  );

  return (
    <main className={cx(styles.screen, floatingActions ? styles.screenHasFloatingActions : "")}>
      <div className={cx(styles.layout, step === "providers" ? styles.layoutWide : "")}>
        <section className={styles.panel} key={step} aria-labelledby="setup-title">
          <div className={styles.heading}>
            <h1 id="setup-title" ref={headingRef} tabIndex={-1}>{t(`setup.titles.${step}`)}</h1>
            {descriptions[step] && <p>{descriptions[step]}</p>}
          </div>
          {step === "import" && (
            <div className={styles.import}>
              <div className={styles.importSurface}>
                <div className={styles.importCopy}>
                  <h2>{t("setup.backup.title")}</h2>
                  <p>{t("setup.backup.description")}</p>
                </div>
                <input ref={fileRef} type="file" hidden accept="application/json,.json" disabled={busy} onChange={(event) => {
                  selectFile(event.target.files?.[0]); event.currentTarget.value = "";
                }} />
                {file && <p className={styles.fileName}>{file.name}</p>}
                <div className={styles.fileActions}>
                  <ActionButton disabled={busy} variant="raised" onClick={() => fileRef.current?.click()}>{file ? t("setup.backup.chooseAnotherFile") : t("setup.backup.chooseFile")}</ActionButton>
                  {file && !importMutation.isSuccess && <ActionButton loading={importMutation.isPending} loadingLabel={t("setup.backup.importing")} variant="primary" onClick={() => importMutation.mutate(file)}>{t("setup.backup.import")}</ActionButton>}
                  {file && !importMutation.isSuccess && <ActionButton disabled={busy} onClick={() => { setFile(null); importMutation.reset(); }}>{t("setup.backup.cancelFile")}</ActionButton>}
                </div>
              </div>
              {fileError && <Notice state="error">{fileError}</Notice>}
              {importMutation.error && <Notice state="error">{importMutation.error.message}</Notice>}
              {importMutation.isSuccess && <p className={styles.importResult} role="status">{t("setup.backup.imported", { media: importMutation.data.media_count, trackings: importMutation.data.tracking_count })}</p>}
            </div>
          )}
          {step === "basics" && (
            <SettingsRows className={styles.basicSettings}>
              {basicOptions.map(({ key, label, options }) => (
                <SettingsSelectRow disabled={busy} key={key} label={label} options={options} value={draft[key]} onChange={(value) => setDraft((current) => ({ ...current, [key]: value }))} />
              ))}
            </SettingsRows>
          )}
          {step === "providers" && isStaff && (
            <div className={styles.providers}>
              <ProviderSettings embedded onNavigationBlockedChange={setProviderBlocked} />
              {providerBlocked && <p className={styles.finePrint} role="status">{t("setup.saveOrCancelProviders")}</p>}
            </div>
          )}
          {preferencesMutation.error && <Notice state="error">{preferencesMutation.error.message}</Notice>}
          {!floatingActions && <div className={styles.actionsInline}>{actions}</div>}
        </section>

      </div>
      {floatingActions && (
        <nav className={styles.actionsFloating} aria-label={t("setup.stepNavigation")}>
          {actions}
        </nav>
      )}
    </main>
  );
}
