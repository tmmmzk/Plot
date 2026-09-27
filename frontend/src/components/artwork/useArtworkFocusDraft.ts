import { useCallback, useState } from "react";

import { artworkFocusCoordinate, type ArtworkFocus } from "../../lib/artwork";

/**
 * Tracks the position an `ArtworkFocusStage` reports before it is applied. The draft is tied to its
 * target, so a position reported for an earlier stage never counts for the next one.
 */
export function useArtworkFocusDraft(target: { initialFocus: ArtworkFocus } | undefined) {
  const [draft, setDraft] = useState<{ target: { initialFocus: ArtworkFocus }; focus: ArtworkFocus }>();
  const report = useCallback((focus: ArtworkFocus) => {
    if (target) setDraft({ target, focus });
  }, [target]);
  const moved = Boolean(target && draft?.target === target && (
    draft.focus.x !== artworkFocusCoordinate(target.initialFocus.x)
    || draft.focus.y !== artworkFocusCoordinate(target.initialFocus.y)
  ));
  return { moved, report };
}
