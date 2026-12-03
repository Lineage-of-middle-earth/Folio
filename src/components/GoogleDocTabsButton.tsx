import { useEffect, useId, useRef, useState } from 'react';
import { ExternalLink, PanelsTopLeft, X } from 'lucide-react';
import { AuthExpiredError, fetchGoogleDocTabs, type GoogleDocTab } from '../lib/googleWorkspaceApi';

interface GoogleDocTabsButtonProps {
  docId?: string | null;
  getToken?: () => Promise<string | null>;
}

function TabLinks({ tabs, docUrl }: { tabs: GoogleDocTab[]; docUrl: string }) {
  return (
    <ul className="space-y-0.5">
      {tabs.map((tab) => (
        <li key={tab.id}>
          <a
            href={`${docUrl}?tab=${encodeURIComponent(tab.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <span className="min-w-0 wrap-anywhere">{tab.title}</span>
            <ExternalLink className="size-3.5 shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
          </a>
          {tab.children.length > 0 && (
            <div className="ms-4 border-s border-neutral-200 ps-1 dark:border-neutral-700">
              <TabLinks tabs={tab.children} docUrl={docUrl} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function ConnectedDocTabs({
  docId,
  getToken,
}: { docId: string; getToken: () => Promise<string | null> }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const headingId = useId();
  const [tabs, setTabs] = useState<GoogleDocTab[] | null>(null);
  const [error, setError] = useState('');
  const docUrl = `https://docs.google.com/document/d/${encodeURIComponent(docId)}/edit`;

  useEffect(() => () => requestRef.current?.abort(), []);

  const loadTabs = async () => {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setTabs(null);
    setError('');
    try {
      const token = await getToken();
      if (request.signal.aborted) return;
      if (!token) throw new AuthExpiredError();
      const result = await fetchGoogleDocTabs(token, docId, request.signal);
      if (!request.signal.aborted) setTabs(result);
    } catch (err) {
      if (request.signal.aborted) return;
      setError(err instanceof AuthExpiredError
        ? 'Reconnect Google Drive to load the tabs.'
        : 'Couldn’t load tabs for this document.');
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label="Google Docs tabs"
        aria-haspopup="dialog"
        title="Google Docs tabs"
        onClick={() => {
          dialogRef.current?.showModal();
          void loadTabs();
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:bg-neutral-800"
      >
        <PanelsTopLeft className="size-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
        <span>Tabs</span>
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby={headingId}
        onClose={() => requestRef.current?.abort()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-black/40 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-100"
      >
        <div>
          <header className="flex items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3 dark:border-neutral-700">
            <h2 id={headingId} className="text-base font-semibold">Google Docs tabs</h2>
            <button
              type="button"
              aria-label="Close tabs"
              onClick={() => dialogRef.current?.close()}
              className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </header>
          <div className="max-h-[min(55dvh,24rem)] overflow-y-auto p-2">
            {error ? (
              <div className="space-y-2 px-2 py-3 text-sm">
                <p role="status" className="text-neutral-600 dark:text-neutral-300">{error}</p>
                <button type="button" onClick={() => void loadTabs()} className="font-medium text-blue-700 hover:underline dark:text-blue-400">
                  Try again
                </button>
              </div>
            ) : tabs === null || tabs.length === 0 ? (
              <p role="status" className="px-2 py-3 text-sm text-neutral-600 dark:text-neutral-300">
                {tabs === null ? 'Loading tabs…' : 'No tabs found.'}
              </p>
            ) : (
              <TabLinks tabs={tabs} docUrl={docUrl} />
            )}
          </div>
          <footer className="border-t border-neutral-200 px-4 py-3 dark:border-neutral-700">
            <a href={docUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400">
              Open in Google Docs <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          </footer>
        </div>
      </dialog>
    </>
  );
}

export function GoogleDocTabsButton({ docId, getToken }: GoogleDocTabsButtonProps) {
  if (!docId || !getToken) return null;
  return <ConnectedDocTabs key={docId} docId={docId} getToken={getToken} />;
}
