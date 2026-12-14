// Set VITE_ARTIFACT=1 when building the Claude artifact preview of Folio.
// That build runs in a sandboxed frame with no network access beyond static
// files, so it skips Google sign-in and opens straight into Guest Mode.
export const IS_ARTIFACT = import.meta.env.VITE_ARTIFACT === '1';

export const FULL_APP_URL = 'https://folio.siddharthpushkar.com/';

// A sandboxed frame can refuse history changes; navigation still works from
// React state, so a refused URL update is safe to ignore.
export function safePushState(url: string): void {
  try {
    window.history.pushState(null, '', url);
  } catch {
    /* sandboxed: keep in-memory navigation */
  }
}

export function safeReplaceState(url: string): void {
  try {
    window.history.replaceState(null, '', url);
  } catch {
    /* sandboxed: keep in-memory navigation */
  }
}
