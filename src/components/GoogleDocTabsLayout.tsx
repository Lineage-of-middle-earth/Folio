import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileText,
  Plus,
  RefreshCw,
  Save,
} from 'lucide-react';
import {
  addGoogleDocTab,
  AuthExpiredError,
  fetchDocTabBlocks,
  fetchGoogleDocTabs,
  syncBlocksToDocTab,
  uid,
  type GoogleDocTab,
} from '../lib/googleWorkspaceApi';
import type { DocBlock } from '../types/workspace';
import { BlockEditor } from './BlockEditor';
import './GoogleDocTabsLayout.css';

interface GoogleDocTabsLayoutProps {
  docId?: string | null;
  token?: string | null;
  getToken?: () => Promise<string | null>;
  children: ReactNode;
}

interface TabContentState {
  blocks: DocBlock[];
  dirty: boolean;
  isSaving: boolean;
  isLoading: boolean;
  error: string;
}

function findTabById(tabs: GoogleDocTab[], tabId: string): GoogleDocTab | null {
  for (const tab of tabs) {
    if (tab.id === tabId) return tab;
    if (tab.children.length > 0) {
      const found = findTabById(tab.children, tabId);
      if (found) return found;
    }
  }
  return null;
}

function countAllTabs(tabs: GoogleDocTab[]): number {
  return tabs.reduce((sum, t) => sum + 1 + countAllTabs(t.children), 0);
}

function TabLinks({
  tabs,
  docUrl,
  activeTabId,
  dirtyByTabId,
  onSelectTab,
}: {
  tabs: GoogleDocTab[];
  docUrl: string;
  activeTabId: string | null;
  dirtyByTabId: Record<string, boolean>;
  onSelectTab: (tab: GoogleDocTab) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {tabs.map((tab) => {
        const isSelected = activeTabId === tab.id;
        const isDirty = Boolean(dirtyByTabId[tab.id]);
        return (
          <li key={tab.id}>
            <div
              className={`group flex items-center gap-1 rounded-md pr-1 transition-colors ${
                isSelected
                  ? 'bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                  : 'text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <button
                type="button"
                aria-current={isSelected ? 'page' : undefined}
                onClick={() => onSelectTab(tab)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm"
                title={`Select tab “${tab.title}”`}
              >
                <FileText className="size-3.5 shrink-0 opacity-65" aria-hidden="true" />
                <span className={`min-w-0 flex-1 truncate ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                  {tab.title}
                </span>
                {isDirty && (
                  <span
                    title="Unsaved tab edits"
                    className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400"
                  />
                )}
              </button>
              <a
                href={`${docUrl}?tab=${encodeURIComponent(tab.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                title={`Open “${tab.title}” in Google Docs`}
                aria-label={`Open ${tab.title} in Google Docs`}
                className="grid size-6 shrink-0 place-items-center rounded text-neutral-400 opacity-60 transition-opacity hover:bg-neutral-200/70 hover:text-neutral-800 hover:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
              >
                <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </div>
            {tab.children.length > 0 && (
              <div className="ms-2 border-s border-neutral-200 ps-1 dark:border-neutral-700">
                <TabLinks
                  tabs={tab.children}
                  docUrl={docUrl}
                  activeTabId={activeTabId}
                  dirtyByTabId={dirtyByTabId}
                  onSelectTab={onSelectTab}
                />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function TabsWorkspace({
  docId,
  token,
  getToken,
  children,
}: {
  docId: string;
  token?: string | null;
  getToken: () => Promise<string | null>;
  children: ReactNode;
}) {
  const [tabs, setTabs] = useState<GoogleDocTab[] | null>(null);
  const [selectedTabId, setSelectedTabId] = useState<string | null>(null);
  const [tabCache, setTabCache] = useState<Record<string, TabContentState>>({});
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [notice, setNotice] = useState('');

  const addButton = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const tabCacheRef = useRef<Record<string, TabContentState>>({});
  const saveTimersRef = useRef<Record<string, number>>({});
  const docUrl = `https://docs.google.com/document/d/${encodeURIComponent(docId)}/edit`;

  const updateTabCache = useCallback(
    (
      tabId: string,
      updater: (prev: TabContentState | undefined) => TabContentState
    ) => {
      const next = {
        ...tabCacheRef.current,
        [tabId]: updater(tabCacheRef.current[tabId]),
      };
      tabCacheRef.current = next;
      setTabCache(next);
    },
    []
  );

  // Cleanup pending save timers on unmount / doc change
  useEffect(() => {
    const timers = saveTimersRef.current;
    return () => {
      Object.values(timers).forEach((id) => window.clearTimeout(id));
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setTabs(null);
      return;
    }
    const request = new AbortController();
    setLoadError('');
    void fetchGoogleDocTabs(token, docId, request.signal)
      .then((result) => {
        if (!request.signal.aborted) {
          setTabs(result);
        }
      })
      .catch((err: unknown) => {
        if (request.signal.aborted) return;
        setLoadError(
          err instanceof AuthExpiredError
            ? 'Reconnect Google Drive to load tabs.'
            : 'Couldn’t load tabs for this document.'
        );
      });
    return () => request.abort();
  }, [docId, token, refresh]);

  const firstTab = tabs && tabs.length > 0 ? tabs[0] : null;
  const effectiveActiveTabId = selectedTabId || firstTab?.id || null;
  const selectedTab = useMemo(
    () => (tabs && effectiveActiveTabId ? findTabById(tabs, effectiveActiveTabId) : null),
    [tabs, effectiveActiveTabId]
  );
  const isEditingSecondaryTab = Boolean(
    selectedTab && firstTab && selectedTab.id !== firstTab.id
  );

  const loadTabContent = useCallback(
    async (tabId: string, forceReload = false) => {
      const cached = tabCacheRef.current[tabId];
      if (!forceReload && cached && !cached.error && !cached.isLoading) {
        return;
      }
      if (!forceReload && cached?.dirty) {
        return;
      }

      updateTabCache(tabId, (prev) => ({
        blocks: prev?.blocks || [{ id: uid('blk'), type: 'paragraph', content: '' }],
        dirty: prev?.dirty ?? false,
        isSaving: false,
        isLoading: true,
        error: '',
      }));

      try {
        const accessToken = token || (await getToken());
        if (!accessToken) {
          throw new AuthExpiredError();
        }
        const loaded = await fetchDocTabBlocks(accessToken, docId, tabId);
        const blocks =
          loaded.blocks.length > 0
            ? loaded.blocks
            : [{ id: uid('blk'), type: 'paragraph' as const, content: '' }];

        updateTabCache(tabId, () => ({
          blocks,
          dirty: false,
          isSaving: false,
          isLoading: false,
          error: '',
        }));
      } catch (err) {
        updateTabCache(tabId, (prev) => ({
          blocks: prev?.blocks || [{ id: uid('blk'), type: 'paragraph', content: '' }],
          dirty: prev?.dirty ?? false,
          isSaving: false,
          isLoading: false,
          error:
            err instanceof AuthExpiredError
              ? 'Reconnect Google Drive to load this tab.'
              : err instanceof Error
                ? err.message
                : 'Couldn’t load this tab’s content.',
        }));
      }
    },
    [docId, getToken, token, updateTabCache]
  );

  const saveTabNow = useCallback(
    async (tabId: string) => {
      if (saveTimersRef.current[tabId]) {
        window.clearTimeout(saveTimersRef.current[tabId]);
        delete saveTimersRef.current[tabId];
      }
      const entry = tabCacheRef.current[tabId];
      if (!entry || entry.isLoading) return;

      const snapshotBlocks = entry.blocks;
      updateTabCache(tabId, (prev) => ({
        blocks: prev?.blocks || snapshotBlocks,
        dirty: prev?.dirty ?? true,
        isSaving: true,
        isLoading: false,
        error: '',
      }));

      try {
        const accessToken = (await getToken()) || token;
        if (!accessToken) {
          throw new AuthExpiredError();
        }
        await syncBlocksToDocTab(accessToken, docId, tabId, snapshotBlocks);
        updateTabCache(tabId, (prev) => {
          const stillMatches = prev?.blocks === snapshotBlocks;
          return {
            blocks: prev?.blocks || snapshotBlocks,
            dirty: stillMatches ? false : Boolean(prev?.dirty),
            isSaving: false,
            isLoading: false,
            error: '',
          };
        });
      } catch (err) {
        updateTabCache(tabId, (prev) => ({
          blocks: prev?.blocks || snapshotBlocks,
          dirty: true,
          isSaving: false,
          isLoading: false,
          error:
            err instanceof AuthExpiredError
              ? 'Reconnect Google Drive to save tab changes.'
              : err instanceof Error
                ? err.message
                : 'Failed to save tab to Google Docs.',
        }));
      }
    },
    [docId, getToken, token, updateTabCache]
  );

  const handleSecondaryBlocksChange = useCallback(
    (tabId: string, nextBlocks: DocBlock[]) => {
      updateTabCache(tabId, (prev) => ({
        blocks: nextBlocks,
        dirty: true,
        isSaving: prev?.isSaving ?? false,
        isLoading: false,
        error: '',
      }));

      if (saveTimersRef.current[tabId]) {
        window.clearTimeout(saveTimersRef.current[tabId]);
      }
      saveTimersRef.current[tabId] = window.setTimeout(() => {
        delete saveTimersRef.current[tabId];
        void saveTabNow(tabId);
      }, 900);
    },
    [saveTabNow, updateTabCache]
  );

  const handleSelectTab = (tab: GoogleDocTab) => {
    setNotice('');
    setSelectedTabId(tab.id);
    if (firstTab && tab.id !== firstTab.id) {
      void loadTabContent(tab.id, false);
    }
  };

  // Cmd/Ctrl+S saves active secondary tab immediately
  useEffect(() => {
    if (!isEditingSecondaryTab || !selectedTab) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveTabNow(selectedTab.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEditingSecondaryTab, saveTabNow, selectedTab]);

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
      if (currentTabs.length === 0) {
        throw new Error(
          'The current tabs could not be confirmed. Refresh the list and try again.'
        );
      }
      // Folio syncs the first tab. Append the new tab so that target stays in place.
      const created = await addGoogleDocTab(
        accessToken,
        docId,
        name,
        countAllTabs(currentTabs)
      );
      setRefresh((value) => value + 1);
      closeForm();
      if (created?.id) {
        updateTabCache(created.id, () => ({
          blocks: [{ id: uid('blk'), type: 'paragraph', content: '' }],
          dirty: false,
          isSaving: false,
          isLoading: false,
          error: '',
        }));
        setSelectedTabId(created.id);
        setNotice(`Added & opened “${name}”.`);
      } else {
        setNotice(`Added “${name}”.`);
      }
    } catch (err) {
      setAddError(
        err instanceof AuthExpiredError
          ? 'Reconnect Google Drive before adding a tab.'
          : err instanceof Error
            ? err.message
            : 'Couldn’t add a tab.'
      );
    } finally {
      submitting.current = false;
      setAdding(false);
    }
  };

  const dirtyByTabId = useMemo(() => {
    const map: Record<string, boolean> = {};
    Object.entries(tabCache).forEach(([id, state]) => {
      if (state.dirty) map[id] = true;
    });
    return map;
  }, [tabCache]);

  const activeSecondaryState =
    isEditingSecondaryTab && selectedTab ? tabCache[selectedTab.id] : undefined;

  return (
    <div className="folio-doc-tabs-layout">
      <div className="folio-doc-tabs-grid">
        <div className="min-w-0 space-y-6">
          {isEditingSecondaryTab && selectedTab ? (
            <div className="space-y-4">
              {/* Secondary Tab Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-200/80 bg-[#FAF9F6] px-3.5 py-2.5 dark:border-neutral-800 dark:bg-[#20201E]">
                <div className="flex min-w-0 items-center gap-2">
                  {firstTab && (
                    <button
                      type="button"
                      onClick={() => setSelectedTabId(firstTab.id)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                      title={`Return to ${firstTab.title}`}
                    >
                      <ArrowLeft className="size-3.5" aria-hidden="true" />
                      <span className="max-w-[7rem] truncate">{firstTab.title}</span>
                    </button>
                  )}
                  <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                    /
                  </span>
                  <span className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                    {selectedTab.title}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {activeSecondaryState?.isSaving ? (
                    <span className="inline-flex items-center gap-1 px-2 text-xs text-blue-600 dark:text-blue-400">
                      <RefreshCw className="size-3 animate-spin" />
                      <span>Saving</span>
                    </span>
                  ) : activeSecondaryState?.dirty ? (
                    <button
                      type="button"
                      onClick={() => void saveTabNow(selectedTab.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg folio-primary px-2.5 py-1 text-xs font-medium text-white"
                      title="Save tab content to Google Docs (⌘S)"
                    >
                      <Save className="size-3.5" />
                      <span>Save tab</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 text-xs text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="size-3.5" />
                      <span>Synced</span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => void loadTabContent(selectedTab.id, true)}
                    disabled={activeSecondaryState?.isLoading}
                    className="grid size-7 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900 disabled:opacity-50 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-300 dark:hover:bg-neutral-800"
                    title="Reload tab from Google Docs"
                    aria-label="Reload tab from Google Docs"
                  >
                    <RefreshCw
                      className={`size-3.5 ${activeSecondaryState?.isLoading ? 'animate-spin' : ''}`}
                    />
                  </button>

                  <a
                    href={`${docUrl}?tab=${encodeURIComponent(selectedTab.id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="grid size-7 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-300 dark:hover:bg-neutral-800"
                    title="Open this tab in Google Docs"
                    aria-label="Open tab in Google Docs"
                  >
                    <ExternalLink className="size-3.5" />
                  </a>
                </div>
              </div>

              {activeSecondaryState?.error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
                >
                  <span>{activeSecondaryState.error}</span>
                  <button
                    type="button"
                    onClick={() => void loadTabContent(selectedTab.id, true)}
                    className="font-medium underline"
                  >
                    Retry
                  </button>
                </div>
              )}

              {activeSecondaryState?.isLoading ? (
                <div className="space-y-3 rounded-xl border border-neutral-200 bg-[#F8F8F7] p-6 dark:border-neutral-800 dark:bg-[#20201E]">
                  <div className="flex items-center gap-2 text-xs text-neutral-500">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    <span>Loading “{selectedTab.title}” from Google Docs…</span>
                  </div>
                  <div className="h-6 w-1/2 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
                  <div className="h-4 w-full animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
                  <div className="h-4 w-4/5 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
                </div>
              ) : (
                <BlockEditor
                  key={`${docId}:${selectedTab.id}`}
                  documentTitle={selectedTab.title}
                  blocks={
                    activeSecondaryState?.blocks || [
                      { id: uid('blk'), type: 'paragraph', content: '' },
                    ]
                  }
                  onChange={(nextBlocks) =>
                    handleSecondaryBlocksChange(selectedTab.id, nextBlocks)
                  }
                />
              )}
            </div>
          ) : (
            children
          )}
        </div>

        <aside
          aria-label="Google Docs tabs"
          className="folio-doc-tabs-panel rounded-xl border border-neutral-200 bg-[#FAF9F6] p-2.5 dark:border-neutral-700 dark:bg-[#20201E]"
        >
          <div className="mb-1 flex items-center justify-between gap-1">
            <h2 className="px-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
              Google Docs tabs
            </h2>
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
                <button
                  type="submit"
                  disabled={adding || !title.trim()}
                  className="folio-primary rounded-md px-2 py-1 text-xs font-medium disabled:opacity-50"
                >
                  {adding ? 'Adding…' : 'Add tab'}
                </button>
                <button
                  type="button"
                  disabled={adding}
                  onClick={closeForm}
                  className="rounded px-1 py-1 text-xs text-neutral-600 hover:underline dark:text-neutral-300"
                >
                  Cancel
                </button>
              </div>
              {addError && (
                <p role="alert" className="break-words text-xs text-red-700 dark:text-red-400">
                  {addError}
                </p>
              )}
            </form>
          )}

          <div className="max-h-[min(40dvh,24rem)] overflow-y-auto">
            {tabs && tabs.length > 0 && (
              <TabLinks
                tabs={tabs}
                docUrl={docUrl}
                activeTabId={effectiveActiveTabId}
                dirtyByTabId={dirtyByTabId}
                onSelectTab={handleSelectTab}
              />
            )}
            {!token ? (
              <button
                type="button"
                onClick={() => void getToken()}
                className="rounded px-2 py-1.5 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                Connect Google Drive
              </button>
            ) : loadError || !tabs?.length ? (
              <p role="status" className="px-2 py-1.5 text-xs text-neutral-600 dark:text-neutral-300">
                {loadError || (tabs === null ? 'Loading tabs…' : 'No tabs found.')}
              </p>
            ) : null}
          </div>
          {notice && (
            <p role="status" className="px-2 pt-1 text-xs text-neutral-600 dark:text-neutral-300">
              {notice}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

export function GoogleDocTabsLayout({
  docId,
  token,
  getToken,
  children,
}: GoogleDocTabsLayoutProps) {
  if (!docId || !getToken) return <>{children}</>;
  return (
    <TabsWorkspace key={docId} docId={docId} token={token} getToken={getToken}>
      {children}
    </TabsWorkspace>
  );
}
