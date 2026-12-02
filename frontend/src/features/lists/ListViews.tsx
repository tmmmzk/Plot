import { useT } from "../../i18n";
import { faArrowLeft, faFilter, faListCheck, faPen, faPlus, faShareNodes, faTrashCan, faWandMagicSparkles } from "@fortawesome/free-solid-svg-icons";

import { PosterButton } from "../../components/poster/PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary, PosterGridFrame } from "../../components/poster/PosterLayout";
import { ActionButton, ButtonRow, DetailSection, EmptyState, LoadError, Notice, OverflowText, PageHeading } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getCategoryLabel } from "../../lib/mediaDefinitions";
import type { MediaList, MediaListItem, MediaListSummary, SmartListSort } from "../../types/lists";
import { ManageListItemsEditor } from "./ListItemsEditors";
import { smartListSortOptions } from "./smartListRules";
import { SmartListRuleSummary } from "./SmartListRuleSummary";
import { cx } from "../../lib/cx";
import styles from "./lists.module.css";

export function ListIndexView({ error, lists, onCreate, onNavigate, onRetry, retrying }: {
  error?: Error | null;
  lists: MediaListSummary[];
  onCreate: () => void;
  onNavigate: (listId: number) => void;
  onRetry: () => void;
  // While that read is on its way, so the retry waits for it rather than starting it over.
  retrying: boolean;
}) {
  const t = useT();
  return <>
    <PageHeading actions={<ActionButton variant="primary" onClick={onCreate}><FontAwesomeIcon icon={faPlus} /> {t("lists.metadata.create")}</ActionButton>} title={t("lists.view.title")} />
    {error && <LoadError disabled={retrying} message={error.message} onRetry={onRetry} />}
    {!error && lists.length === 0 && (
      // The heading's button makes the first list, so the empty state only says what a list can be.
      <EmptyState description={t("lists.view.emptyDescription")} title={t("lists.view.emptyTitle")} />
    )}
    {lists.length > 0 && <div className={styles.coverGrid}>
      {lists.map((item) => <button className={cx(styles.coverCard, item.cover_url && styles.hasCover)} key={item.id} onClick={() => onNavigate(item.id)} type="button">
        {item.cover_url && <img alt="" loading="lazy" src={item.cover_url} style={{ objectPosition: `${item.cover_focus_x * 100}% ${item.cover_focus_y * 100}%` }} />}
        <span className={styles.coverCopy}>
          <OverflowText as="strong" focusParent lines={2} tooltip={item.title}>{item.title}</OverflowText>
          {item.description && <OverflowText lines={2} tooltip={item.description}>{item.description}</OverflowText>}
        </span>
        <span className={styles.coverCount}>
          {item.kind === "smart" && <span><FontAwesomeIcon icon={faWandMagicSparkles} /> {t("lists.view.smartMark")}</span>}
          <span>{t("lists.add.itemCount", { count: item.item_count })}</span>
        </span>
      </button>)}
    </div>}
  </>;
}

/** A work in a list: its poster, title, category and year. The home shows lists with the same card. */
export function ListPosterCard({ inRail, item, onOpen, role }: { inRail?: boolean; item: MediaListItem; onOpen: () => void; role?: "listitem" }) {
  const t = useT();
  const typeLabel = getCategoryLabel(t, item.classification.effective);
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
  const t = useT();
  return <label className={styles.smartListSort}>
    {/* Every label shares one grid cell, so the control stays as wide as the longest one. */}
    <span aria-hidden="true" className={styles.smartListSortLabels}>
      {smartListSortOptions(t).map((option) => <span data-current={option.value === value || undefined} key={option.value}>{option.label}</span>)}
    </span>
    <select aria-label={t("lists.view.sort")} value={value} onChange={(event) => onChange(event.target.value as SmartListSort)}>
      {smartListSortOptions(t).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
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
  onReloadItems,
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
  onReloadItems?: () => Promise<MediaListItem[]>;
  onSaveItems: (mediaIds: number[], baseMediaIds: number[]) => void;
  onShare: () => void;
  onSortChange: (sort: SmartListSort) => void;
  /** The smart list's order as last picked, which may still be saving. */
  sort?: SmartListSort;
}) {
  const t = useT();
  const smartRules = list.kind === "smart" ? list.rules : null;
  return <>
    <ButtonRow><ActionButton onClick={onNavigateBack}><FontAwesomeIcon icon={faArrowLeft} /> {t("lists.view.all")}</ActionButton></ButtonRow>
    <PageHeading title={list.title} subtitle={list.description || undefined} />
    <ButtonRow>
      {!smartRules && <ActionButton onClick={onShare}><FontAwesomeIcon icon={faShareNodes} /> {t("lists.view.share")}</ActionButton>}
      <ActionButton onClick={onEdit}><FontAwesomeIcon icon={faPen} /> {t("lists.view.edit")}</ActionButton>
      <ActionButton variant="danger" onClick={onDelete}><FontAwesomeIcon icon={faTrashCan} /> {t("lists.view.delete")}</ActionButton>
    </ButtonRow>
    <DetailSection>
      {smartRules ? <>
        <div className={styles.sectionHeading}><h2>{t("lists.view.works")}</h2><ButtonRow>
          <SmartListSortSelect value={sort ?? smartRules.sort} onChange={onSortChange} />
          <ActionButton variant="primary" onClick={onEditRules}><FontAwesomeIcon icon={faFilter} /> {t("lists.rules.edit")}</ActionButton>
        </ButtonRow></div>
        <SmartListRuleSummary rules={smartRules} />
        {list.items.length > 0
          ? <ListPosterGrid items={list.items} onOpenItem={onOpenItem} />
          : <Notice>{t("lists.view.noMatches")}</Notice>}
      </> : managing ? <ManageListItemsEditor
        error={manageError}
        initial={list.items}
        pending={managePending}
        onCancel={onCancelManage}
        onReload={onReloadItems}
        onSave={onSaveItems}
      /> : <>
        <div className={styles.sectionHeading}><h2>{t("lists.view.works")}</h2><ButtonRow>
          <ActionButton variant="primary" onClick={onAdd}><FontAwesomeIcon icon={faPlus} /> {t("lists.items.add")}</ActionButton>
          {!!list.items.length && <ActionButton onClick={onManage}><FontAwesomeIcon icon={faListCheck} /> {t("lists.view.manage")}</ActionButton>}
        </ButtonRow></div>
        {list.items.length > 0
          ? <ListPosterGrid items={list.items} onOpenItem={onOpenItem} />
          : <Notice>{t("lists.view.noItems")}</Notice>}
      </>}
    </DetailSection>
  </>;
}
