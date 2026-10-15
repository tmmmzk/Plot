import { faSliders } from "@fortawesome/free-solid-svg-icons";
import { useState } from "react";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";

import { DialogFrame } from "../../components/dialog/DialogFrame";
import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ActionButton, Select } from "../../components/ui";
import type { LibrarySort } from "../../lib/mediaDefinitions";
import type { UserPreferences } from "../../types/preferences";
import { cx } from "../../lib/cx";
import libraryStyles from "./library.module.css";


export function LibraryViewControls({
  duplicateDisplay,
  grouping,
  onDuplicateDisplayChange,
  onGroupingChange,
  onSortChange,
  sortBy
}: {
  duplicateDisplay: UserPreferences["duplicate_display"];
  grouping: UserPreferences["library_grouping"];
  onDuplicateDisplayChange: (value: UserPreferences["duplicate_display"]) => void;
  onGroupingChange: (value: UserPreferences["library_grouping"]) => void;
  onSortChange: (value: LibrarySort) => void;
  sortBy: LibrarySort;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <>
      <div className={cx(libraryStyles.controls, libraryStyles.desktopControls)}>
        <label><span className="srOnly">목록 구성</span><Select className={libraryStyles.controlSelect} aria-label="목록 구성" value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">상태별 보기</option><option value="none">한 번에 보기</option></Select></label>
        <label><span className="srOnly">회차 표시</span><Select className={libraryStyles.controlSelect} aria-label="회차 표시" value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">최근 기록만</option><option value="all">모든 회차</option></Select></label>
        <label><span className="srOnly">정렬</span><Select className={libraryStyles.controlSelect} aria-label="정렬" value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">최근 수정순</option><option value="title">제목순</option><option value="release">출시일순</option><option value="progress">진행률순</option></Select></label>
      </div>
      <ActionButton className={libraryStyles.mobileViewButton} onClick={() => setMobileOpen(true)} size="compact" type="button">
        <FontAwesomeIcon className={libraryStyles.mobileViewIcon} icon={faSliders} /><span className={libraryStyles.mobileViewLabel}>보기 옵션</span>
      </ActionButton>
      <DialogPresence>{mobileOpen && (
        <DialogFrame className={libraryStyles.filterDialog} title="라이브러리 보기" onClose={() => setMobileOpen(false)}>
          <div className={libraryStyles.filterFields}>
            <label>
              <span>목록 구성</span>
              <select aria-label="목록 구성" value={grouping} onChange={(event) => onGroupingChange(event.target.value as UserPreferences["library_grouping"])}><option value="status">상태별 보기</option><option value="none">한 번에 보기</option></select>
            </label>
            <label>
              <span>회차 표시</span>
              <select aria-label="회차 표시" value={duplicateDisplay} onChange={(event) => onDuplicateDisplayChange(event.target.value as UserPreferences["duplicate_display"])}><option value="latest">최근 기록만</option><option value="all">모든 회차</option></select>
            </label>
            <label>
              <span>정렬</span>
              <select aria-label="정렬" value={sortBy} onChange={(event) => onSortChange(event.target.value as LibrarySort)}><option value="recent">최근 수정순</option><option value="title">제목순</option><option value="release">출시일순</option><option value="progress">진행률순</option></select>
            </label>
          </div>
          <ActionButton variant="primary" className={libraryStyles.filterDone} onClick={() => setMobileOpen(false)} size="large" type="button">완료</ActionButton>
        </DialogFrame>
      )}</DialogPresence>
    </>
  );
}
