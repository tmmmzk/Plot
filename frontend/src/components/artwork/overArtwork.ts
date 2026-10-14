import { createContext, useContext } from "react";

/**
 * Whether the screen is drawn over the home background artwork rather than the page color. The layout that shows
 * the artwork provides it; parts that paint the page color (rail edge fades, dark text) read it to adapt.
 */
export const OverArtworkContext = createContext(false);

export function useOverArtwork() {
  return useContext(OverArtworkContext);
}
