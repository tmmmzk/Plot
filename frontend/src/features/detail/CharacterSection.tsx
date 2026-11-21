import { useT } from "../../i18n";
import { faArrowUpRightFromSquare } from "@fortawesome/free-solid-svg-icons";
import { useEffect, useState } from "react";

import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ActionButton, ActionLink, DetailSection } from "../../components/ui";
import { FontAwesomeIcon } from "../../components/ui/FontAwesomeIcon";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import { DragScrollRailSkeleton } from "../../components/scroll/DragScrollRailSkeleton";
import { SkeletonRegion } from "../../components/ui/Skeleton";
import { cx } from "../../lib/cx";
import type { CatalogCredits, ItemSummary, SearchResult } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { creditCards, creditCountLabel, characterSectionLabels, hasMoreCredits, type CreditCard } from "./characterPresentation";
import { CreditCardItem, CreditCardSkeleton } from "./CreditDetail";
import { CreditDialog, type CreditDialogOpening, type CreditListSource } from "./CreditDialog";
import detailStyles from "./detail.module.css";
import characterStyles from "./character-detail.module.css";

/** Plot stores only the first page of an AniList work's characters, and the whole list is read at AniList
 * rather than fetched in the app. Its characters tab carries the voice actors too. */
function anilistCharactersUrl(work: SearchResult["source"]) {
  return work.url ? `${work.url}/characters` : null;
}

export function CharacterSection({ credits, onOpenRelated, preferences, source }: {
  credits: CatalogCredits;
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
  source: CreditListSource;
}) {
  const t = useT();
  const [opening, setOpening] = useState<CreditDialogOpening | null>(null);
  const cards = creditCards(credits, preferences.show_voice_actor_info);
  const sourceKey = (source.kind === "library" ? `library:${source.mediaId}` : `catalog:${source.result.source.provider}:${source.result.source.id}:${source.result.media_type}`) + `:${source.group ?? ""}`;
  useEffect(() => setOpening(null), [sourceKey]);
  const work = source.kind === "library" ? source.work : source.result.source;
  return <DetailSection className={detailStyles.charactersSection}>
    {(["character", "person"] as const).map((kind) => {
      const group = cards.filter((card) => card.kind === kind);
      if (!group.length) return null;
      const labels = characterSectionLabels(t, kind);
      const collection = kind === "character" ? credits.characters : credits.performers;
      const more = hasMoreCredits(collection);
      const openList = () => setOpening({ kind, list: true });
      // An AniList work never opens the dialog, which holds only the stored first page of its list.
      const atAniList = work.provider === "anilist";
      const externalUrl = more && atAniList ? anilistCharactersUrl(work) : null;
      const opensList = more && !atAniList;
      const count = creditCountLabel(t, collection);
      return <DragScrollRail
        key={kind}
        actions={<>
          {count && <span className={detailStyles.sectionCount} data-testid={`credit-count-${kind}`}>{count}</span>}
          {externalUrl
            ? <ActionLink className={detailStyles.listButton} href={externalUrl} size="compact">{t("detail.credits.viewAll")}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></ActionLink>
            : opensList && <ActionButton aria-haspopup="dialog" className={cx(detailStyles.headingButton, detailStyles.listButton)} size="compact" onClick={openList}>{t("detail.credits.viewAll")}</ActionButton>}
        </>}
        className={characterStyles.rail}
        heading={<h2>{labels.heading}</h2>}
        headingClassName={detailStyles.sectionHeading}
        itemCount={group.length + (externalUrl || opensList ? 1 : 0)}
        label={labels.itemLabel}
      >
        {group.map((card, index) => <CreditCardItem card={card} key={index} preferences={preferences} onOpen={(opened) => setOpening({ kind, list: false, card: opened })} />)}
        {externalUrl
          ? <a className={cx(characterStyles.item, characterStyles.moreItem)} href={externalUrl} rel="noreferrer" target="_blank">
            <strong>{t("detail.credits.viewAll")}<FontAwesomeIcon icon={faArrowUpRightFromSquare} /></strong>
            <span>AniList</span>
          </a>
          : opensList && <button aria-haspopup="dialog" className={cx(characterStyles.item, characterStyles.moreItem)} onClick={openList} type="button">
            <strong>{t("detail.credits.viewAll")}</strong>
            {count && <span>{count}</span>}
          </button>}
      </DragScrollRail>;
    })}
    <DialogPresence>{opening && <CreditDialog onClose={() => setOpening(null)} onOpenRelated={onOpenRelated} opening={opening} preferences={preferences} source={source} />}</DialogPresence>
  </DetailSection>;
}

// A work's or a season's cast while it is on its way.
export function CharacterSectionSkeleton({ kind = "person" }: { kind?: CreditCard["kind"] }) {
  const t = useT();
  const { heading } = characterSectionLabels(t, kind);
  return <DetailSection className={detailStyles.charactersSection}>
    <SkeletonRegion className={detailStyles.charactersSkeleton} sweep={false}>
      <DragScrollRailSkeleton className={characterStyles.rail} heading={<h2>{heading}</h2>} headingClassName={detailStyles.sectionHeading} locked>
        {Array.from({ length: 4 }, (_, index) => <CreditCardSkeleton key={index} />)}
      </DragScrollRailSkeleton>
    </SkeletonRegion>
  </DetailSection>;
}
