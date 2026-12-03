import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { addGoogleDocTab, AuthExpiredError, fetchGoogleDocTabs, type GoogleDocTab } from '../lib/googleWorkspaceApi';
import './GoogleDocTabsLayout.css';

interface GoogleDocTabsLayoutProps {
  docId?: string | null;
  token?: string | null;
  getToken?: () => Promise<string | null>;
  children: ReactNode;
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
            className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <span className="min-w-0 wrap-anywhere">{tab.title}</span>
            <ExternalLink className="size-3 shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
          </a>
          {tab.children.length > 0 && (
            <div className="ms-2 border-s border-neutral-200 ps-1 dark:border-neutral-700">
              <TabLinks tabs={tab.children} docUrl={docUrl} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function TabsPanel({ docId, token, getToken }: {
  docId: string;
  token?: string | null;
  getToken: () => Promise<string | null>;
}) {
  const [tabs, setTabs] = useState<GoogleDocTab[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [notice, setNotice] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const docUrl = `https://docs.google.com/document/d/${encodeURIComponent(docId)}/edit`;

  useEffect(() => {
    if (!token) {
      setTabs(null);
      return;
    }
    const request = new AbortController();
    setLoadError('');
    void fetchGoogleDocTabs(token, docId, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setTabs(result);
      })
      .catch((err: unknown) => {
        if (request.signal.aborted) return;
        setLoadError(err instanceof AuthExpiredError
          ? 'Reconnect Google Drive to load tabs.'
          : 'Couldn’t load tabs for this document.');
      });
    return () => request.abort();
  }, [docId, token, refresh]);

  const closeForm = () => {
    setTitle('');
    setAddError('');
    setShowForm(false);
    addButton.current?.focus();
  };

  const createTab = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = title.trim();
    if (!name || submitting.current) return;

    submitting.current = true;
    setAdding(true);
    setAddError('');
    setNotice('');
    try {
      const accessToken = await getToken();
      if (!accessToken) throw new AuthExpiredError();
      const currentTabs = await fetchGoogleDocTabs(accessToken, docId);
      if (currentTabs.length === 0) throw new Error('The current tabs could not be confirmed. Refresh the list and try again.');
      // Folio syncs the first tab. Append the new tab so that target stays in place.
      await addGoogleDocTab(accessToken, docId, name, currentTabs.length);
      setRefresh((value) => value + 1);
      closeForm();
      setNotice(`Added “${name}”.`);
    } catch (err) {
      setAddError(err instanceof AuthExpiredError
        ? 'Reconnect Google Drive before adding a tab.'
        : err instanceof Error ? err.message : 'Couldn’t add a tab.');
    } finally {
      submitting.current = false;
      setAdding(false);
    }
  };

  return (
    <aside aria-label="Google Docs tabs" className="folio-doc-tabs-panel rounded-xl border border-neutral-200 bg-[#FAF9F6] p-2.5 dark:border-neutral-700 dark:bg-[#20201E]">
      <div className="mb-1 flex items-center justify-between gap-1">
        <h2 className="px-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">Google Docs tabs</h2>
        <div className="flex shrink-0 items-center gap-0.5">
          {token && (
            <button
              type="button"
              title="Refresh tabs"
              aria-label="Refresh Google Docs tabs"
              onClick={() => setRefresh((value) => value + 1)}
              className="grid size-7 place-items-center rounded-md text-neutral-600 hover:bg-neutral-200/60 dark:text-neutral-300 dark:hover:bg-neutral-700"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            ref={addButton}
            type="button"
            title="Add Google Docs tab"
            aria-label="Add Google Docs tab"
            aria-expanded={showForm}
            disabled={!token || tabs === null}
            onClick={() => {
              if (adding) return;
              if (showForm) closeForm();
              else {
                setShowForm(true);
                setNotice('');
              }
            }}
            className="grid size-7 place-items-center rounded-md text-neutral-700 hover:bg-neutral-200/60 disabled:opacity-40 dark:text-neutral-200 dark:hover:bg-neutral-700"
          >
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {showForm && (
        <form
          onSubmit={(event) => void createTab(event)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (!adding) closeForm();
          }}
          className="mb-2 space-y-2 rounded-lg border border-neutral-200 bg-white p-2 dark:border-neutral-700 dark:bg-[#191918]"
        >
          <input
            autoFocus
            aria-label="Tab name"
            placeholder="Tab name"
            disabled={adding}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setAddError('');
            }}
            className="w-full rounded border border-neutral-200 bg-transparent px-2 py-1.5 text-xs dark:border-neutral-700"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={adding || !title.trim()} className="folio-primary rounded-md px-2 py-1 text-xs font-medium disabled:opacity-50">
              {adding ? 'Adding…' : 'Add tab'}
            </button>
            <button type="button" disabled={adding} onClick={closeForm} className="rounded px-1 py-1 text-xs text-neutral-600 hover:underline dark:text-neutral-300">
              Cancel
            </button>
          </div>
          {addError && <p role="alert" className="break-words text-xs text-red-700 dark:text-red-400">{addError}</p>}
        </form>
      )}

      <div className="max-h-[min(40dvh,24rem)] overflow-y-auto">
        {tabs && tabs.length > 0 && <TabLinks tabs={tabs} docUrl={docUrl} />}
        {!token ? (
          <button type="button" onClick={() => void getToken()} className="rounded px-2 py-1.5 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400">
            Connect Google Drive
          </button>
        ) : loadError || !tabs?.length ? (
          <p role="status" className="px-2 py-1.5 text-xs text-neutral-600 dark:text-neutral-300">
            {loadError || (tabs === null ? 'Loading tabs…' : 'No tabs found.')}
          </p>
        ) : null}
      </div>
      {notice && <p role="status" className="px-2 pt-1 text-xs text-neutral-600 dark:text-neutral-300">{notice}</p>}
    </aside>
  );
}

export function GoogleDocTabsLayout({ docId, token, getToken, children }: GoogleDocTabsLayoutProps) {
  if (!docId || !getToken) return <>{children}</>;
  return (
    <div className="folio-doc-tabs-layout">
      <div className="folio-doc-tabs-grid">
        <div className="min-w-0 space-y-6">{children}</div>
        <TabsPanel key={docId} docId={docId} token={token} getToken={getToken} />
      </div>
    </div>
  );
}
