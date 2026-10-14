import { faArrowLeft, faFilter, faListCheck, faPen, faPlus, faShareNodes, faTrashCan, faWandMagicSparkles } from "@fortawesome/free-solid-svg-icons";

import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary, PosterGridFrame } from "../../components/poster/PosterLayout";
import { ActionButton, Notice, OverflowText, PageHeading } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import type { MediaList, MediaListItem, MediaListSummary, SmartListSort } from "../../types/lists";
import { ManageListItemsEditor } from "./ListItemsEditors";
import { smartListSortOptions } from "./smartListRules";
import { SmartListRuleSummary } from "./SmartListRuleSummary";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";

export function ListIndexView({ error, lists, onCreate, onNavigate }: {
  error?: Error | null;
  lists: MediaListSummary[];
  onCreate: () => void;
  onNavigate: (listId: number) => void;
}) {
  return <>
    <PageHeading actions={<ActionButton variant="primary" onClick={onCreate}><FontAwesomeIcon icon={faPlus} /> 새 리스트</ActionButton>} title="리스트" />
    {error && <Notice state="error">{error.message}</Notice>}
    {!error && lists.length === 0 && <Notice>만든 리스트가 없습니다. 새 리스트를 만들어 주세요.</Notice>}
    {lists.length > 0 && <div className={styles.coverGrid}>
      {lists.map((item) => <button className={cx(styles.coverCard, item.cover_url && styles.hasCover)} key={item.id} onClick={() => onNavigate(item.id)} type="button">
        {item.cover_url && <img alt="" loading="lazy" src={item.cover_url} style={{ objectPosition: `${item.cover_focus_x * 100}% ${item.cover_focus_y * 100}%` }} />}
        <span className={styles.coverCopy}>
          <OverflowText as="strong" focusParent lines={2} tooltip={item.title}>{item.title}</OverflowText>
          {item.description && <OverflowText lines={2} tooltip={item.description}>{item.description}</OverflowText>}
        </span>
        <span className={styles.coverCount}>
          {item.kind === "smart" && <><FontAwesomeIcon icon={faWandMagicSparkles} /> 스마트 · </>}
          {item.item_count}개 항목
        </span>
      </button>)}
    </div>}
  </>;
}

/** A work in a list: its poster, title, category and year. The home shows lists with the same card. */
export function ListPosterCard({ inRail, item, onOpen, role }: { inRail?: boolean; item: MediaListItem; onOpen: () => void; role?: "listitem" }) {
  const typeLabel = getMediaTypeLabel(item.classification.effective);
  const summary = [typeLabel, item.release_year].filter(Boolean).join(" · ");
  return <PosterCardSlot inRail={inRail} role={role}>
    <PosterButton
      onOpen={onOpen}
      placeholder={typeLabel}
      posterUrl={item.images.poster.url}
      title={item.title}
    />
    <PosterMetaRow><PosterSummary textOnly tooltip={summary}>{summary}</PosterSummary></PosterMetaRow>
  </PosterCardSlot>;
}

function ListPosterGrid({ items, onOpenItem }: {
  items: MediaListItem[];
  onOpenItem: (item: MediaListItem) => void;
}) {
  return <PosterGridFrame role="list">
    {items.map((item) => <ListPosterCard item={item} key={item.id} onOpen={() => onOpenItem(item)} role="listitem" />)}
  </PosterGridFrame>;
}

/**
 * Sits in the button row, so it shows button-sized text over a transparent native select. The
 * select keeps the 16px mobile font that stops iOS from zooming in on focus.
 */
function SmartListSortSelect({ onChange, value }: { onChange: (sort: SmartListSort) => void; value: SmartListSort }) {
  return <label className={styles.smartListSort}>
    {/* Every label shares one grid cell, so the control stays as wide as the longest one. */}
    <span aria-hidden="true" className={styles.smartListSortLabels}>
      {smartListSortOptions.map((option) => <span data-current={option.value === value || undefined} key={option.value}>{option.label}</span>)}
    </span>
    <select aria-label="정렬" value={value} onChange={(event) => onChange(event.target.value as SmartListSort)}>
      {smartListSortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}

export function ListDetailView({
  list,
  manageError,
  managePending,
  managing,
  onAdd,
  onCancelManage,
  onDelete,
  onEdit,
  onEditRules,
  onManage,
  onNavigateBack,
  onOpenItem,
  onSaveItems,
  onShare,
  onSortChange,
  sort
}: {
  list: MediaList;
  manageError?: string;
  managePending: boolean;
  managing: boolean;
  onAdd: () => void;
  onCancelManage: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onEditRules: () => void;
  onManage: () => void;
  onNavigateBack: () => void;
  // A work in the library opens its detail screen, any other its catalog screen.
  onOpenItem: (item: MediaListItem) => void;
  onSaveItems: (mediaIds: number[]) => void;
  onShare: () => void;
  onSortChange: (sort: SmartListSort) => void;
  /** The smart list's order as last picked, which may still be saving. */
  sort?: SmartListSort;
}) {
  const smartRules = list.kind === "smart" ? list.rules : null;
  return <>
    <div className="artworkEditorActions"><ActionButton onClick={onNavigateBack}><FontAwesomeIcon icon={faArrowLeft} /> 모든 리스트</ActionButton></div>
    <PageHeading title={list.title} subtitle={list.description || undefined} />
    <div className="artworkEditorActions">
      {!smartRules && <ActionButton onClick={onShare}><FontAwesomeIcon icon={faShareNodes} /> 공유</ActionButton>}
      <ActionButton onClick={onEdit}><FontAwesomeIcon icon={faPen} /> 수정</ActionButton>
      <ActionButton variant="danger" onClick={onDelete}><FontAwesomeIcon icon={faTrashCan} /> 삭제</ActionButton>
    </div>
    <section className="detailSection">
      {smartRules ? <>
        <div className="settingsSectionHeading"><h2>작품</h2><div className="artworkEditorActions">
          <SmartListSortSelect value={sort ?? smartRules.sort} onChange={onSortChange} />
          <ActionButton variant="primary" onClick={onEditRules}><FontAwesomeIcon icon={faFilter} /> 조건 편집</ActionButton>
        </div></div>
        <SmartListRuleSummary rules={smartRules} />
        {list.items.length > 0
          ? <ListPosterGrid items={list.items} onOpenItem={onOpenItem} />
          : <Notice>조건에 맞는 작품이 없습니다. 기록이 바뀌면 자동으로 채워집니다.</Notice>}
      </> : managing ? <ManageListItemsEditor
        error={manageError}
        initial={list.items}
        pending={managePending}
        onCancel={onCancelManage}
        onSave={onSaveItems}
      /> : <>
        <div className="settingsSectionHeading"><h2>작품</h2><div className="artworkEditorActions">
          <ActionButton variant="primary" onClick={onAdd}><FontAwesomeIcon icon={faPlus} /> 작품 추가</ActionButton>
          {!!list.items.length && <ActionButton onClick={onManage}><FontAwesomeIcon icon={faListCheck} /> 관리</ActionButton>}
        </div></div>
        {list.items.length > 0
          ? <ListPosterGrid items={list.items} onOpenItem={onOpenItem} />
          : <Notice>아직 추가한 작품이 없습니다.</Notice>}
      </>}
    </section>
  </>;
}
