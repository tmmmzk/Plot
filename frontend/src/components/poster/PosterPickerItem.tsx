import { memo } from "react";

import { PosterButton } from "./PosterCards";
import { PosterCardSlot, PosterMetaRow, PosterSummary } from "./PosterLayout";

type PosterPickerItemProps<Value> = {
  className?: string;
  disabled?: boolean;
  label: string;
  meta: string;
  onToggle: (value: Value, picked: boolean) => void;
  placeholder: string;
  posterUrl: string;
  selected: boolean;
  title: string;
  /** What the card picks, handed back to `onToggle`. */
  value: Value;
};

/**
 * A work in a picker grid. The poster itself picks it and picking it again lets it go, so every picker reads the same:
 * a picked work is darkened with a check, the pick shows at once without waiting on a save, and no button sits under
 * the card. `label` names the work and what picking it does; `aria-pressed` says whether it is picked.
 *
 * A pick draws only its own card again, and typing a search draws none: the grid hands every card the same `onToggle`
 * (one kept from `useLatestCallback` or `useCallback`) and the work as read, and the card's other props are plain values.
 */
function PickerItem<Value>({ className, disabled = false, label, meta, onToggle, placeholder, posterUrl, selected, title, value }: PosterPickerItemProps<Value>) {
  return (
    <PosterCardSlot className={className}>
      <PosterButton
        disabled={disabled}
        label={label}
        onOpen={() => onToggle(value, !selected)}
        placeholder={placeholder}
        posterUrl={posterUrl}
        pressed={selected}
        title={title}
      />
      <PosterMetaRow><PosterSummary textOnly tooltip={meta}>{meta}</PosterSummary></PosterMetaRow>
    </PosterCardSlot>
  );
}

// `memo` drops the type parameter, so it is put back.
export const PosterPickerItem = memo(PickerItem) as typeof PickerItem;
