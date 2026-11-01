/**
 * Names the browser tab after the screen. React puts it ahead of the page's own `<title>`, which names the tab
 * again once this one is gone.
 */
export function DocumentTitle({ title }: { title?: string }) {
  return title ? <title>{`${title} - Plot`}</title> : null;
}
