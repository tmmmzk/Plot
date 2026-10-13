import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { getPreferences, importUserData, updatePreferences } from "../../api/auth";
import { ActionButton, Notice } from "../../components/ui";
import { dateFormatOptions, themeOptions, timeFormatOptions } from "../../lib/preferenceOptions";
import { preferencesMutationScope } from "../../lib/preferences";
import { queryKeys } from "../../lib/queryKeys";
import { useTheme } from "../../lib/theme";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import type { UserPreferences } from "../../types/preferences";
import { ProviderSettings } from "../settings/ProviderSettings";
import styles from "./SetupScreen.module.css";

type Step = "welcome" | "import" | "basics" | "providers" | "complete";
type BasicKey = "theme" | "date_format" | "time_format";
const basicOptions: Array<{ key: BasicKey; label: string; options: ReadonlyArray<readonly [string, string]> }> = [
  { key: "theme", label: "테마", options: themeOptions },
  { key: "date_format", label: "날짜 형식", options: dateFormatOptions },
  { key: "time_format", label: "시간 형식", options: timeFormatOptions }
];
function basicDraft(preferences: UserPreferences) {
  return { theme: preferences.theme, date_format: preferences.date_format, time_format: preferences.time_format };
}

function validateBackupFile(file: File) {
  if (file.size > 25 * 1024 * 1024) return "25MB 이하의 파일을 선택해 주세요.";
  if (!file.size) return "비어 있는 파일입니다. 백업 파일을 다시 선택해 주세요.";
  if (!file.name.toLowerCase().endsWith(".json")) return "Plot에서 내보낸 JSON 파일을 선택해 주세요.";
  return "";
}

export function SetupScreen({ isStaff, preferences, onFinish }: {
  isStaff: boolean;
  preferences: UserPreferences;
  onFinish: () => void;
}) {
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
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.preferences, updated)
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
        queryClient.setQueryData(queryKeys.preferences, refreshed.value);
        setDraft(basicDraft(refreshed.value));
      } else {
        setFileError("기록은 불러왔지만 표시 설정을 새로 읽지 못했습니다. 다음 화면에서 설정을 확인해 주세요.");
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
    const error = validateBackupFile(selected);
    if (error) setFileError(error);
    else setFile(selected);
  };
  const titles: Record<Step, string> = {
    welcome: "Plot에 오신 걸 환영합니다.",
    import: "기존 기록을 가져올까요?",
    basics: "표시 설정",
    providers: "제공자 설정",
    complete: "준비가 끝났어요."
  };
  const descriptions: Partial<Record<Step, string>> = {
    complete: importMutation.isSuccess ? "불러온 기록은 라이브러리에 있습니다." : undefined
  };
  const floatingActions = step !== "welcome" && step !== "complete";

  const actions = (
    <div className={styles.actions}>
          {step === "welcome" && <>
            <ActionButton disabled={busy} onClick={() => void complete(true)} size="compact">건너뛰기</ActionButton>
            <ActionButton disabled={busy} onClick={() => moveTo("basics")} size="compact" variant="primary">다음</ActionButton>
          </>}
          {step === "import" && <>
            <ActionButton disabled={busy} onClick={() => moveTo(isStaff ? "providers" : "basics")} size="compact">이전</ActionButton>
            <ActionButton disabled={busy || Boolean(file && !importMutation.isSuccess)} onClick={() => void complete()} size="compact" variant="primary">다음</ActionButton>
          </>}
          {step === "basics" && <>
            <ActionButton disabled={busy} onClick={() => moveTo("welcome")} size="compact">이전</ActionButton>
            <ActionButton disabled={busy} onClick={() => void saveBasics()} size="compact" variant="primary">다음</ActionButton>
          </>}
          {step === "providers" && <>
            <ActionButton disabled={busy || providerBlocked} onClick={() => moveTo("basics")} size="compact">이전</ActionButton>
            <ActionButton disabled={busy || providerBlocked} onClick={() => moveTo("import")} size="compact" variant="primary">다음</ActionButton>
          </>}
          {step === "complete" && <>
            <ActionButton onClick={() => moveTo("import")} size="compact">이전</ActionButton>
            <ActionButton onClick={onFinish} size="compact" variant="primary">시작하기</ActionButton>
          </>}
    </div>
  );

  return (
    <main className={[styles.screen, floatingActions ? styles.screenHasFloatingActions : ""].filter(Boolean).join(" ")}>
      <div className={[styles.layout, step === "providers" ? styles.layoutWide : ""].filter(Boolean).join(" ")}>
        <section className={styles.panel} key={step} aria-labelledby="setup-title">
          <div className={styles.heading}>
            <h1 id="setup-title" ref={headingRef} tabIndex={-1}>{titles[step]}</h1>
            {descriptions[step] && <p>{descriptions[step]}</p>}
          </div>
          {step === "import" && (
            <div className={styles.import}>
              <div className={styles.importSurface}>
                <div className={styles.importCopy}>
                  <h2>Plot 백업</h2>
                  <p>라이브러리, 리스트, 감상 기록과 표시 설정을 가져옵니다.</p>
                </div>
                <input ref={fileRef} type="file" hidden accept="application/json,.json" disabled={busy} onChange={(event) => {
                  selectFile(event.target.files?.[0]); event.currentTarget.value = "";
                }} />
                {file && <p className={styles.fileName}>{file.name}</p>}
                <div className={styles.fileActions}>
                  <ActionButton disabled={busy} variant="raised" onClick={() => fileRef.current?.click()}>{file ? "다른 파일 선택" : "파일 선택"}</ActionButton>
                  {file && !importMutation.isSuccess && <ActionButton loading={importMutation.isPending} loadingLabel="불러오는 중" variant="primary" onClick={() => importMutation.mutate(file)}>불러오기</ActionButton>}
                  {file && !importMutation.isSuccess && <ActionButton disabled={busy} onClick={() => { setFile(null); importMutation.reset(); }}>선택 취소</ActionButton>}
                </div>
              </div>
              {fileError && <Notice state="error">{fileError}</Notice>}
              {importMutation.error && <Notice state="error">{importMutation.error.message}</Notice>}
              {importMutation.isSuccess && <p className={styles.importResult} role="status">작품 {importMutation.data.media_count}개와 기록 {importMutation.data.tracking_count}개를 불러왔습니다.</p>}
            </div>
          )}
          {step === "basics" && (
            <div className={["settingsRows", styles.basicSettings].filter(Boolean).join(" ")}>
              {basicOptions.map(({ key, label, options }) => (
                <label className="settingsRow" key={key}>
                  <strong>{label}</strong>
                  <select disabled={busy} value={draft[key]} onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}>
                    {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}
          {step === "providers" && isStaff && (
            <div className={styles.providers}>
              <ProviderSettings onNavigationBlockedChange={setProviderBlocked} />
              {providerBlocked && <p className={styles.finePrint} role="status">변경 사항을 저장하거나 취소해 주세요.</p>}
            </div>
          )}
          {preferencesMutation.error && <Notice state="error">{preferencesMutation.error.message}</Notice>}
          {!floatingActions && <div className={styles.actionsInline}>{actions}</div>}
        </section>

      </div>
      {floatingActions && (
        <nav className={styles.actionsFloating} aria-label="온보딩 이동">
          {actions}
        </nav>
      )}
    </main>
  );
}
