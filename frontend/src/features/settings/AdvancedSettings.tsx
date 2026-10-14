import { faDownload, faTrashCan, faUpload } from "@fortawesome/free-solid-svg-icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { exportUserData, importUserData } from "../../api/auth";
import { clearSearchCache } from "../../api/catalog";
import { DestructiveActionConfirm } from "../../components/dialog/DestructiveActionConfirm";
import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { useToast } from "../../components/feedback/Toast";
import { ActionButton, Notice, SettingsSection } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { clearClientImageCaches } from "../../lib/cache";
import { queryKeys } from "../../lib/queryKeys";
import { invalidateTrackingQueries } from "../../lib/trackingCache";
import { cx } from "../../lib/cx";
import settingsStyles from "./settings.module.css";

export function AdvancedSettings() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [cacheDeleteConfirmOpen, setCacheDeleteConfirmOpen] = useState(false);
  const dataImportInputRef = useRef<HTMLInputElement>(null);
  const cacheClearMutation = useMutation({
    mutationFn: async () => {
      await Promise.all([clearSearchCache(), clearClientImageCaches()]);
    },
    onSuccess: () => {
      for (const queryKey of [
        queryKeys.providers.search,
        queryKeys.providers.catalog,
        queryKeys.library.structureRoot,
        queryKeys.providers.catalogStructure,
        queryKeys.library.structures()
      ])
        queryClient.removeQueries({ queryKey });
      setCacheDeleteConfirmOpen(false);
    }
  });
  const dataExportMutation = useMutation({
    mutationFn: exportUserData,
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast("데이터 백업 파일을 만들었습니다");
    }
  });
  const dataImportMutation = useMutation({
    mutationFn: importUserData,
    onSuccess: async (result) => {
      await Promise.all([
        invalidateTrackingQueries(queryClient),
        queryClient.invalidateQueries({ queryKey: queryKeys.preferences })
      ]);
      showToast(`작품 ${result.media_count}개와 기록 ${result.tracking_count}개를 불러왔습니다`);
    }
  });
  const selectDataImport = (file?: File) => {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      showToast("백업 파일은 25MB 이하만 불러올 수 있습니다", "error");
      return;
    }
    dataImportMutation.mutate(file);
  };

  return (
    <>
      <div className={settingsStyles.tabPanel}>
        <SettingsSection className="dataTransferSettings" title="데이터">
          <div className={cx(settingsStyles.cacheSettingsCopy, "dataTransferCopy")}>
            <p>라이브러리, 리스트, 시즌·에피소드 기록, 활동 이력과 표시 설정을 JSON 파일로 보관할 수 있습니다.</p>
            <p>
              불러올 때 같은 작품과 회차는 파일 내용으로 갱신되며, 파일에 없는 기존 기록은 유지됩니다. 비밀번호와 보안
              설정은 포함되지 않습니다.
            </p>
          </div>
          <div className={settingsStyles.dataTransferActions}>
            <ActionButton
              disabled={dataImportMutation.isPending}
              loading={dataExportMutation.isPending}
              onClick={() => dataExportMutation.mutate()}
            >
              <FontAwesomeIcon icon={faDownload} />
              {dataExportMutation.isPending ? "내보내는 중" : "데이터 내보내기"}
            </ActionButton>
            <input
              accept="application/json,.json"
              hidden
              onChange={(event) => {
                selectDataImport(event.target.files?.[0]);
                event.currentTarget.value = "";
              }}
              ref={dataImportInputRef}
              type="file"
            />
            <ActionButton
              className="dataImportButton"
              disabled={dataExportMutation.isPending}
              loading={dataImportMutation.isPending}
              onClick={() => dataImportInputRef.current?.click()}
            >
              <FontAwesomeIcon icon={faUpload} />
              {dataImportMutation.isPending ? "불러오는 중" : "데이터 불러오기"}
            </ActionButton>
          </div>
          {dataExportMutation.error && <Notice state="error">{dataExportMutation.error.message}</Notice>}
          {dataImportMutation.error && <Notice state="error">{dataImportMutation.error.message}</Notice>}
        </SettingsSection>
        <SettingsSection className="cacheSettings" title="캐시">
          <div className={settingsStyles.cacheSettingsCopy}>
            <p>
              검색 결과와 검색 중 불러온 이미지는 화면을 빠르게 열고 외부 API 서버의 부하를 줄이기 위해 캐시에
              저장됩니다.
            </p>
            <p>
              삭제해도 라이브러리 작품용으로 서버에 보관된 이미지는 유지됩니다. 서버의 공용 임시 이미지 캐시는 관리자
              계정에서만 함께 삭제됩니다.
            </p>
          </div>
          <ActionButton
            className={settingsStyles.cacheClearButton}
            loading={cacheClearMutation.isPending}
            onClick={() => {
              cacheClearMutation.reset();
              setCacheDeleteConfirmOpen(true);
            }}
          >
            <FontAwesomeIcon icon={faTrashCan} />
            {cacheClearMutation.isPending ? "삭제 중" : "캐시 삭제"}
          </ActionButton>
          {cacheClearMutation.error && <Notice state="error">{cacheClearMutation.error.message}</Notice>}
          {cacheClearMutation.isSuccess && <Notice state="success">캐시를 삭제했습니다</Notice>}
        </SettingsSection>
      </div>
      <DialogPresence>{cacheDeleteConfirmOpen && (
        <DialogFrame
          size="compact"
          onClose={() => setCacheDeleteConfirmOpen(false)}
          title="캐시 삭제"
        >
          <DestructiveActionConfirm
            confirmLabel="캐시 삭제"
            description={
              <>검색 결과와 임시 이미지를 삭제합니다. 다음 검색과 화면 로딩 시 필요한 정보를 다시 불러옵니다.</>
            }
            error={cacheClearMutation.error?.message}
            loading={cacheClearMutation.isPending}
            loadingLabel="캐시 삭제 중"
            onCancel={() => {
              cacheClearMutation.reset();
              setCacheDeleteConfirmOpen(false);
            }}
            onConfirm={() => cacheClearMutation.mutate()}
          />
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
