import { useEffect } from "react";

const siteName = "Plot";

/** Names the browser tab after the screen; without a title the tab keeps the site's name. */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} - ${siteName}`;
    return () => { document.title = siteName; };
  }, [title]);
}
