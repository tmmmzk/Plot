import { useEffect, useState } from "react";

import { DialogPresence } from "../../components/dialog/DialogPresence";
import { ActionButton } from "../../components/ui";
import { DragScrollRail } from "../../components/scroll/DragScrollRail";
import type { CatalogCredits, ItemSummary } from "../../types/media";
import type { UserPreferences } from "../../types/preferences";
import { creditCards, creditCountLabel, characterSectionLabels, hasMoreCredits } from "./characterPresentation";
import { CreditCardItem } from "./CreditDetail";
import { CreditDialog, type CreditDialogOpening, type CreditListSource } from "./CreditDialog";

export function CharacterSection({ credits, onOpenRelated, preferences, source }: {
  credits: CatalogCredits;
  onOpenRelated: (work: ItemSummary) => void;
  preferences: UserPreferences;
  source: CreditListSource;
}) {
  const [opening, setOpening] = useState<CreditDialogOpening | null>(null);
  const cards = creditCards(credits, preferences.show_voice_actor_info);
  const sourceKey = source.kind === "library" ? `library:${source.mediaId}` : `catalog:${source.result.source.provider}:${source.result.source.id}:${source.result.media_type}`;
  useEffect(() => setOpening(null), [sourceKey]);
  return <section className="charactersSection detailSection">
    {(["character", "person"] as const).map((kind) => {
      const group = cards.filter((card) => card.kind === kind);
      if (!group.length) return null;
      const labels = characterSectionLabels(kind);
      const collection = kind === "character" ? credits.characters : credits.performers;
      const more = hasMoreCredits(collection);
      const openList = () => setOpening({ kind, list: true });
      return <DragScrollRail
        key={kind}
        actions={<>
          <span className="sectionCount">{creditCountLabel(collection)}</span>
          {more && <ActionButton aria-haspopup="dialog" className="creditListButton" size="compact" onClick={openList}>전체 보기</ActionButton>}
        </>}
        className="characterRail"
        heading={<h2>{labels.heading}</h2>}
        headingClassName="detailSectionHeading"
        itemCount={group.length + (more ? 1 : 0)}
        label={labels.itemLabel}
      >
        {group.map((card, index) => <CreditCardItem card={card} key={index} preferences={preferences} onOpen={(opened) => setOpening({ kind, list: false, card: opened })} />)}
        {more && <button aria-haspopup="dialog" className="characterItem characterMoreItem" onClick={openList} type="button">
          <strong>전체 보기</strong>
          <span>{creditCountLabel(collection)}</span>
        </button>}
      </DragScrollRail>;
    })}
    <DialogPresence>{opening && <CreditDialog credits={credits} onClose={() => setOpening(null)} onOpenRelated={onOpenRelated} opening={opening} preferences={preferences} source={source} />}</DialogPresence>
  </section>;
}
