import { faArrowLeft, faListCheck, faPen, faPlus, faShareNodes, faTrashCan } from "@fortawesome/free-solid-svg-icons";

import { PosterButton } from "../../components/poster/PosterCards";
import { ActionButton, Notice, OverflowText, PageHeading } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { getMediaTypeLabel } from "../../lib/mediaDefinitions";
import type { MediaList, MediaListSummary } from "../../types/lists";
import { ManageListItemsEditor } from "./ListItemsEditors";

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
    {lists.length > 0 && <div className="listCoverGrid">
      {lists.map((item) => <button className={`listCoverCard${item.cover_url ? " hasCover" : ""}`} key={item.id} onClick={() => onNavigate(item.id)} type="button">
        {item.cover_url && <img alt="" loading="lazy" src={item.cover_url} style={{ objectPosition: `${item.cover_focus_x * 100}% ${item.cover_focus_y * 100}%` }} />}
        <span className="listCoverCopy">
          <OverflowText as="strong" focusParent lines={2} tooltip={item.title}>{item.title}</OverflowText>
          {item.description && <OverflowText lines={2} tooltip={item.description}>{item.description}</OverflowText>}
        </span>
        <span className="listCoverCount">{item.item_count}개 항목</span>
      </button>)}
    </div>}
  </>;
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
  onManage,
  onNavigateBack,
  onOpenCatalog,
  onOpenDetail,
  onSaveItems,
  onShare
}: {
  list: MediaList;
  manageError?: string;
  managePending: boolean;
  managing: boolean;
  onAdd: () => void;
  onCancelManage: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onManage: () => void;
  onNavigateBack: () => void;
  onOpenCatalog: (item: MediaList["items"][number]) => void;
  onOpenDetail: (entryId: number) => void;
  onSaveItems: (mediaIds: number[]) => void;
  onShare: () => void;
}) {
  return <>
    <div className="artworkEditorActions"><ActionButton onClick={onNavigateBack}><FontAwesomeIcon icon={faArrowLeft} /> 모든 리스트</ActionButton></div>
    <PageHeading title={list.title} subtitle={list.description || undefined} />
    <div className="artworkEditorActions">
      <ActionButton onClick={onShare}><FontAwesomeIcon icon={faShareNodes} /> 공유</ActionButton>
      <ActionButton onClick={onEdit}><FontAwesomeIcon icon={faPen} /> 수정</ActionButton>
      <ActionButton variant="danger" onClick={onDelete}><FontAwesomeIcon icon={faTrashCan} /> 삭제</ActionButton>
    </div>
    <section className="detailSection">
      {managing ? <ManageListItemsEditor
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
        {list.items.length > 0 ? <div className="posterGrid" role="list">
          {list.items.map((item) => <article className="posterCardSlot" key={item.media_id} role="listitem">
            <PosterButton
              onOpen={() => item.entry_id ? onOpenDetail(item.entry_id) : onOpenCatalog(item)}
              placeholder={getMediaTypeLabel(item.library_category || item.media_type)}
              posterUrl={item.poster_url}
              title={item.title}
            />
            <div className="posterMetaRow"><OverflowText className="posterSummary posterSummaryText" tooltip={[getMediaTypeLabel(item.library_category || item.media_type), item.year].filter(Boolean).join(" · ")}>{[getMediaTypeLabel(item.library_category || item.media_type), item.year].filter(Boolean).join(" · ")}</OverflowText></div>
          </article>)}
        </div> : <Notice>아직 추가한 작품이 없습니다.</Notice>}
      </>}
    </section>
  </>;
}
