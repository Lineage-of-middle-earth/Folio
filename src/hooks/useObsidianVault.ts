import { IS_ARTIFACT, FULL_APP_URL } from '../lib/artifactMode';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DocBlock,
  ObsidianBacklinkEntry,
  ObsidianBaseRecord,
  ObsidianConnectionMode,
  ObsidianNoteRecord,
  ObsidianOpenTab,
  ObsidianQuickSearchNote,
  ObsidianVaultNode,
  ObsidianVaultSummary,
} from '../types/workspace';
import {
  FSDirectoryHandle,
  FSFileHandle,
  StoredVaultEntry,
  buildVaultTreeFromPaths,
  collectFolderPaths,
  countFoldersInTree,
  createBaseOnDisk,
  createFolderOnDisk,
  createNoteOnDisk,
  deleteNoteOnDisk,
  downloadMarkdownFile,
  getFileSystemCapabilities,
  importObsidianVaultFromFileList,
  isSameDirectoryHandle,
  loadVaultEntriesFromIDB,
  parseNestedNoteInput,
  pickLocalObsidianVault,
  queryVaultPermission,
  readMarkdownFromHandle,
  removeVaultEntryFromIDB,
  renameNoteOnDisk,
  requestVaultPermission,
  sanitizeFolderSegment,
  saveVaultEntryToIDB,
  scanVaultDirectoryHandle,
  writeMarkdownToHandle,
} from '../lib/obsidianVaultFs';
import {
  blocksToMarkdown,
  buildBacklinkIndex,
  buildNoteRecordFromMarkdown,
  getNoteBaseName,
  getParentFolderPath,
  resolveWikilinkPath,
  splitFrontmatter,
  updateMarkdownFrontmatterProperty,
  updateMarkdownNoteTags,
} from '../lib/obsidianMarkdown';
import { DEFAULT_OBSIDIAN_BASE_YAML } from '../lib/obsidianBase';

const AUTOSAVE_PREF_KEY = 'folio_obsidian_autosave_v1';
const ACTIVE_VAULT_PREF_KEY = 'folio_obsidian_active_vault_v1';

interface UseObsidianVaultOptions {
  initialNotePath?: string | null;
  initialVaultId?: string | null;
  onNotify?: (message: string) => void;
  onLogActivity?: (title: string, action: string) => void;
}

interface VaultInstanceState {
  id: string;
  name: string;
  mode: ObsidianConnectionMode;
  rootHandle: FSDirectoryHandle | null;
  fileHandles: Record<string, FSFileHandle>;
  extraFolders: string[];
  tree: ObsidianVaultNode[];
  notePaths: string[];
  notesByPath: Record<string, ObsidianNoteRecord>;
  basePaths: string[];
  baseFilesByPath: Record<string, ObsidianBaseRecord>;
  activeNotePath: string | null;
  addedAt: number;
  lastOpenedAt: number;
}

export interface ObsidianVaultController {
  activeVaultId: string | null;
  vaults: ObsidianVaultSummary[];
  mode: ObsidianConnectionMode;
  vaultName: string | null;
  tree: ObsidianVaultNode[];
  folderPaths: string[];
  notePaths: string[];
  notesByPath: Record<string, ObsidianNoteRecord>;
  basePaths: string[];
  baseFilesByPath: Record<string, ObsidianBaseRecord>;
  activeNotePath: string | null;
  activeNote: ObsidianNoteRecord | null;
  activeBase: ObsidianBaseRecord | null;
  isScanning: boolean;
  isLoadingNote: boolean;
  error: string | null;
  clearError: () => void;
  autoSave: boolean;
  toggleAutoSave: () => void;
  capabilities: {
    hasDirectoryPicker: boolean;
    inIframe: boolean;
    canUseLiveFS: boolean;
  };
  allTags: string[];
  tagCounts: Record<string, number>;
  backlinksForActive: ObsidianBacklinkEntry[];
  dirtyNotesCount: number;
  totalNoteCount: number;
  totalDirtyCount: number;
  quickSearchNotes: ObsidianQuickSearchNote[];
  openTabs: ObsidianOpenTab[];
  activeTabId: string | null;
  connectLiveVault: () => Promise<boolean>;
  reconnectSavedVault: (vaultId?: string) => Promise<boolean>;
  importFallbackFolder: (files: FileList) => Promise<void>;
  switchVault: (vaultId: string) => Promise<void>;
  disconnectVault: (vaultId?: string) => Promise<void>;
  refreshVaultFromDisk: () => Promise<void>;
  selectNote: (path: string, vaultId?: string) => Promise<void>;
  openNoteInNewTab: (path: string, vaultId?: string) => Promise<void>;
  activateTab: (tabId: string) => Promise<void>;
  closeTab: (tabId: string) => void;
  getTabNoteMeta: (tab: ObsidianOpenTab) => {
    title: string;
    vaultName: string;
    dirty: boolean;
  };
  deselectNote: () => void;
  updateNoteBlocks: (path: string, nextBlocks: DocBlock[]) => void;
  updateNoteRawMarkdown: (path: string, nextRaw: string) => void;
  addTagToNote: (path: string, tag: string) => void;
  removeTagFromNote: (path: string, tag: string) => void;
  updateNoteProperty: (path: string, key: string, value: string) => void;
  createBaseFile: (folderPath: string, name: string, initialContent?: string) => Promise<string | null>;
  updateBaseRaw: (path: string, nextRaw: string) => void;
  saveBaseNow: (path: string) => Promise<void>;
  saveNoteNow: (path: string, vaultId?: string) => Promise<void>;
  reloadNoteFromDisk: (path: string) => Promise<void>;
  createNote: (folderPath: string, name: string) => Promise<string | null>;
  createFolder: (parentFolderPath: string, name: string) => Promise<string | null>;
  renameNote: (oldPath: string, newBaseName: string) => Promise<string | null>;
  deleteNote: (path: string) => Promise<void>;
  downloadNote: (path: string) => void;
  openOrCreateWikilink: (target: string) => Promise<void>;
  resolveWikilink: (target: string) => string | null;
}

function makeTimerKey(vaultId: string, path: string): string {
  return `${vaultId}::${path}`;
}

export function useObsidianVault({
  initialNotePath = null,
  initialVaultId = null,
  onNotify,
  onLogActivity,
}: UseObsidianVaultOptions = {}): ObsidianVaultController {
  const capabilities = useMemo(() => getFileSystemCapabilities(), []);

  const [vaultStates, setVaultStates] = useState<Record<string, VaultInstanceState>>({});
  const [activeVaultId, setActiveVaultId] = useState<string | null>(null);
  const [openTabs, setOpenTabs] = useState<ObsidianOpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isLoadingNote, setIsLoadingNote] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [autoSave, setAutoSave] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTOSAVE_PREF_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const vaultStatesRef = useRef<Record<string, VaultInstanceState>>({});
  const activeVaultIdRef = useRef<string | null>(null);
  const openTabsRef = useRef<ObsidianOpenTab[]>([]);
  const activeTabIdRef = useRef<string | null>(null);
  const autoSaveTimersRef = useRef<Record<string, number>>({});

  const commitTabs = useCallback(
    (nextTabs: ObsidianOpenTab[], nextActiveTabId: string | null) => {
      openTabsRef.current = nextTabs;
      activeTabIdRef.current = nextActiveTabId;
      setOpenTabs(nextTabs);
      setActiveTabId(nextActiveTabId);
    },
    []
  );

  const ensureOrReplaceTab = useCallback(
    (vaultId: string, path: string, mode: 'replace' | 'new-tab') => {
      const existing = openTabsRef.current.find(
        (t) => t.vaultId === vaultId && t.path === path
      );
      if (existing) {
        commitTabs(openTabsRef.current, existing.id);
        return;
      }
      if (mode === 'replace' && activeTabIdRef.current) {
        const idx = openTabsRef.current.findIndex(
          (t) => t.id === activeTabIdRef.current
        );
        if (idx !== -1) {
          const updated = [...openTabsRef.current];
          updated[idx] = { ...updated[idx], vaultId, path };
          commitTabs(updated, updated[idx].id);
          return;
        }
      }
      const newTab: ObsidianOpenTab = {
        id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        vaultId,
        path,
      };
      commitTabs([...openTabsRef.current, newTab], newTab.id);
    },
    [commitTabs]
  );

  const commitVaultStates = useCallback(
    (
      updater: (
        prev: Record<string, VaultInstanceState>
      ) => Record<string, VaultInstanceState>
    ) => {
      const next = updater(vaultStatesRef.current);
      vaultStatesRef.current = next;
      setVaultStates(next);
    },
    []
  );

  const updateSingleVault = useCallback(
    (
      vaultId: string,
      updater: (curr: VaultInstanceState) => VaultInstanceState
    ) => {
      const curr = vaultStatesRef.current[vaultId];
      if (!curr) return;
      const updated = updater(curr);
      const next = { ...vaultStatesRef.current, [vaultId]: updated };
      vaultStatesRef.current = next;
      setVaultStates(next);
    },
    []
  );

  const setActiveVault = useCallback((vaultId: string | null) => {
    activeVaultIdRef.current = vaultId;
    setActiveVaultId(vaultId);
    try {
      if (vaultId) {
        localStorage.setItem(ACTIVE_VAULT_PREF_KEY, vaultId);
      } else {
        localStorage.removeItem(ACTIVE_VAULT_PREF_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleAutoSave = useCallback(() => {
    setAutoSave((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTOSAVE_PREF_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const clearError = useCallback(() => setError(null), []);

  // Load note or .base content lazily in live-fs mode
  const loadNoteFromHandle = useCallback(
    async (
      vaultId: string,
      path: string,
      forceReload = false
    ): Promise<ObsidianNoteRecord | null> => {
      const vault = vaultStatesRef.current[vaultId];
      if (!vault) return null;

      if (path.toLowerCase().endsWith('.base')) {
        const existingBase = vault.baseFilesByPath[path];
        if ((!forceReload && existingBase?.dirty) || vault.mode !== 'live-fs') {
          return null;
        }
        const handle = vault.fileHandles[path];
        if (!handle) return null;
        try {
          const { content, lastModified } = await readMarkdownFromHandle(handle);
          const baseRec: ObsidianBaseRecord = {
            path,
            title: path.split('/').pop()?.replace(/\.base$/i, '') || path,
            rawContent: content,
            dirty: false,
            isSaving: false,
            lastSavedAt: new Date(lastModified).toISOString(),
            lastModified,
          };
          updateSingleVault(vaultId, (curr) => ({
            ...curr,
            baseFilesByPath: { ...curr.baseFilesByPath, [path]: baseRec },
          }));
        } catch (err) {
          setError(
            err instanceof Error
              ? `Could not read "${path}": ${err.message}`
              : `Could not read "${path}".`
          );
        }
        return null;
      }

      const existing = vault.notesByPath[path];
      if (!forceReload && existing && existing.dirty) {
        return existing;
      }

      if (vault.mode !== 'live-fs') {
        return existing || null;
      }

      const handle = vault.fileHandles[path];
      if (!handle) return existing || null;

      setIsLoadingNote(true);
      try {
        const { content, lastModified } = await readMarkdownFromHandle(handle);
        const record = buildNoteRecordFromMarkdown(path, content, lastModified, {
          dirty: false,
          lastSavedAt: new Date(lastModified).toISOString(),
        });
        updateSingleVault(vaultId, (curr) => ({
          ...curr,
          notesByPath: { ...curr.notesByPath, [path]: record },
        }));
        return record;
      } catch (err) {
        setError(
          err instanceof Error
            ? `Could not read "${path}": ${err.message}`
            : `Could not read "${path}".`
        );
        return existing || null;
      } finally {
        setIsLoadingNote(false);
      }
    },
    [updateSingleVault]
  );

  // Hydrate notes in background so #tags and [[backlinks]] work across the vault
  const hydrateVaultIndexInBackground = useCallback(
    async (
      vaultId: string,
      paths: string[],
      handles: Record<string, FSFileHandle>
    ) => {
      const limit = Math.min(paths.length, 250);
      const batchSize = 20;
      for (let i = 0; i < limit; i += batchSize) {
        if (!vaultStatesRef.current[vaultId]) return;
        const slice = paths.slice(i, i + batchSize);
        const results = await Promise.all(
          slice.map(async (p) => {
            const currentVault = vaultStatesRef.current[vaultId];
            if (!currentVault || currentVault.notesByPath[p]?.dirty) return null;
            const handle = handles[p];
            if (!handle) return null;
            try {
              const { content, lastModified } = await readMarkdownFromHandle(handle);
              return buildNoteRecordFromMarkdown(p, content, lastModified, {
                dirty: false,
                lastSavedAt: new Date(lastModified).toISOString(),
              });
            } catch {
              return null;
            }
          })
        );
        const updates: Record<string, ObsidianNoteRecord> = {};
        const currentVault = vaultStatesRef.current[vaultId];
        if (!currentVault) return;
        results.forEach((rec) => {
          if (rec && !currentVault.notesByPath[rec.path]?.dirty) {
            updates[rec.path] = rec;
          }
        });
        if (Object.keys(updates).length > 0) {
          updateSingleVault(vaultId, (curr) => {
            const merged = { ...curr.notesByPath };
            for (const [k, rec] of Object.entries(updates)) {
              if (!merged[k]?.dirty) {
                merged[k] = rec;
              }
            }
            return { ...curr, notesByPath: merged };
          });
        }
      }
    },
    [updateSingleVault]
  );

  const openAndScanRootHandle = useCallback(
    async (
      vaultId: string,
      handle: FSDirectoryHandle,
      preferredNotePath?: string | null,
      addedAt = Date.now()
    ): Promise<boolean> => {
      setIsScanning(true);
      setError(null);
      try {
        const scanned = await scanVaultDirectoryHandle(handle);
        const prevVault = vaultStatesRef.current[vaultId];
        const validSet = new Set(scanned.notePaths);
        const retainedNotes: Record<string, ObsidianNoteRecord> = {};
        if (prevVault) {
          Object.entries(prevVault.notesByPath).forEach(([p, rec]) => {
            if (validSet.has(p)) {
              retainedNotes[p] = rec;
            }
          });
        }
        const mergedBases: Record<string, ObsidianBaseRecord> = {
          ...scanned.baseFilesByPath,
        };
        if (prevVault) {
          Object.entries(prevVault.baseFilesByPath).forEach(([p, rec]) => {
            if (rec.dirty && mergedBases[p]) {
              mergedBases[p] = rec;
            }
          });
        }

        const candidatePath =
          (preferredNotePath && scanned.fileHandles[preferredNotePath]
            ? preferredNotePath
            : null) ||
          (prevVault?.activeNotePath && scanned.fileHandles[prevVault.activeNotePath]
            ? prevVault.activeNotePath
            : null) ||
          scanned.notePaths[0] ||
          scanned.basePaths[0] ||
          null;

        const now = Date.now();
        const nextVault: VaultInstanceState = {
          id: vaultId,
          name: handle.name,
          mode: 'live-fs',
          rootHandle: handle,
          fileHandles: scanned.fileHandles,
          extraFolders: [],
          tree: scanned.tree,
          notePaths: scanned.notePaths,
          notesByPath: retainedNotes,
          basePaths: scanned.basePaths,
          baseFilesByPath: mergedBases,
          activeNotePath: candidatePath,
          addedAt: prevVault?.addedAt ?? addedAt,
          lastOpenedAt: now,
        };

        commitVaultStates((prev) => ({ ...prev, [vaultId]: nextVault }));

        if (candidatePath) {
          if (vaultId === activeVaultIdRef.current && !activeTabIdRef.current) {
            ensureOrReplaceTab(vaultId, candidatePath, 'new-tab');
          }
          await loadNoteFromHandle(vaultId, candidatePath, false);
        }

        void hydrateVaultIndexInBackground(
          vaultId,
          scanned.notePaths,
          scanned.fileHandles
        );
        return true;
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to scan the selected Obsidian vault folder.'
        );
        return false;
      } finally {
        setIsScanning(false);
      }
    },
    [commitVaultStates, ensureOrReplaceTab, hydrateVaultIndexInBackground, loadNoteFromHandle]
  );

  // Restore saved vaults from IndexedDB on initial mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!capabilities.hasDirectoryPicker) return;
      const savedEntries = await loadVaultEntriesFromIDB();
      if (!savedEntries.length || cancelled) return;

      let preferredId: string | null = initialVaultId || null;
      if (!preferredId) {
        try {
          preferredId = localStorage.getItem(ACTIVE_VAULT_PREF_KEY);
        } catch {
          preferredId = null;
        }
      }
      const chosenId =
        savedEntries.find((e) => e.id === preferredId)?.id || savedEntries[0].id;

      const initialStates: Record<string, VaultInstanceState> = {};
      const grantedEntries: StoredVaultEntry[] = [];

      for (const entry of savedEntries) {
        const perm = capabilities.canUseLiveFS
          ? await queryVaultPermission(entry.handle)
          : 'prompt';
        if (cancelled) return;

        initialStates[entry.id] = {
          id: entry.id,
          name: entry.name || entry.handle.name,
          mode: perm === 'granted' ? 'live-fs' : 'needs-permission',
          rootHandle: entry.handle,
          fileHandles: {},
          extraFolders: [],
          tree: [],
          notePaths: [],
          notesByPath: {},
          basePaths: [],
          baseFilesByPath: {},
          activeNotePath: entry.id === chosenId ? initialNotePath : null,
          addedAt: entry.addedAt,
          lastOpenedAt: entry.lastOpenedAt,
        };

        if (perm === 'granted') {
          grantedEntries.push(entry);
        }
      }

      commitVaultStates(() => initialStates);
      setActiveVault(chosenId);

      // Scan active granted vault first, then remaining granted vaults
      const orderedGranted = [
        ...grantedEntries.filter((e) => e.id === chosenId),
        ...grantedEntries.filter((e) => e.id !== chosenId),
      ];
      for (const entry of orderedGranted) {
        if (cancelled) return;
        await openAndScanRootHandle(
          entry.id,
          entry.handle,
          entry.id === chosenId ? initialNotePath : null,
          entry.addedAt
        );
      }
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectLiveVault = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      const handle = await pickLocalObsidianVault();
      const existingVaults = Object.values(vaultStatesRef.current);

      let matchedId: string | null = null;
      for (const existing of existingVaults) {
        if (
          existing.rootHandle &&
          (await isSameDirectoryHandle(existing.rootHandle, handle))
        ) {
          matchedId = existing.id;
          break;
        }
      }

      const now = Date.now();
      const vaultId =
        matchedId ||
        `vault_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const addedAt =
        (matchedId && vaultStatesRef.current[matchedId]?.addedAt) || now;

      await saveVaultEntryToIDB({
        id: vaultId,
        name: handle.name,
        handle,
        addedAt,
        lastOpenedAt: now,
      });

      setActiveVault(vaultId);
      const ok = await openAndScanRootHandle(vaultId, handle, null, addedAt);
      if (ok) {
        onNotify?.(
          matchedId
            ? `Refreshed Obsidian vault "${handle.name}"`
            : `Connected Obsidian vault "${handle.name}"`
        );
        if (!matchedId) {
          onLogActivity?.(handle.name, 'Connected local Obsidian vault');
        }
      }
      return ok;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      if (err instanceof DOMException && err.name === 'SecurityError') {
        setError(
          IS_ARTIFACT
            ? `This preview isn't allowed to connect to folders on your computer. Open Folio at ${FULL_APP_URL} to connect your vault, or use "Import vault" here to work on a copy.`
            : 'Direct folder access is restricted inside an embedded preview frame. Open Folio in a full browser tab for live disk writes, or use "Import vault" to work on a copy.'
        );
        return false;
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not open local Obsidian vault folder.'
      );
      return false;
    }
  }, [onLogActivity, onNotify, openAndScanRootHandle, setActiveVault]);

  const reconnectSavedVault = useCallback(
    async (vaultId?: string): Promise<boolean> => {
      setError(null);
      const targetId = vaultId || activeVaultIdRef.current;
      const targetVault = targetId ? vaultStatesRef.current[targetId] : null;
      const savedHandle = targetVault?.rootHandle;

      if (!targetId || !savedHandle) {
        return connectLiveVault();
      }

      try {
        const granted = await requestVaultPermission(savedHandle);
        if (!granted) {
          setError(
            'Folder write permission was not granted. Click Reconnect to try again or select another vault folder.'
          );
          return false;
        }
        const now = Date.now();
        await saveVaultEntryToIDB({
          id: targetId,
          name: savedHandle.name,
          handle: savedHandle,
          addedAt: targetVault.addedAt,
          lastOpenedAt: now,
        });
        setActiveVault(targetId);
        const ok = await openAndScanRootHandle(
          targetId,
          savedHandle,
          targetVault.activeNotePath,
          targetVault.addedAt
        );
        if (ok) {
          onNotify?.(`Reconnected "${savedHandle.name}"`);
        }
        return ok;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'SecurityError') {
          setError(
            'Browser blocked direct disk access in this embedded frame. Open Folio in a standalone browser tab to reconnect live disk sync, or use Import Mode below.'
          );
          return false;
        }
        setError(
          err instanceof Error ? err.message : 'Failed to reconnect vault.'
        );
        return false;
      }
    },
    [connectLiveVault, onNotify, openAndScanRootHandle, setActiveVault]
  );

  const importFallbackFolder = useCallback(
    async (files: FileList) => {
      setIsScanning(true);
      setError(null);
      try {
        const imported = await importObsidianVaultFromFileList(files);
        const now = Date.now();
        const existingMatch = Object.values(vaultStatesRef.current).find(
          (v) =>
            v.mode === 'fallback-import' &&
            v.name.toLowerCase() === imported.vaultName.toLowerCase()
        );
        const vaultId =
          existingMatch?.id ||
          `import_${now}_${Math.random().toString(36).slice(2, 6)}`;

        const firstNote =
          (existingMatch?.activeNotePath &&
          (imported.notesByPath[existingMatch.activeNotePath] ||
            imported.baseFilesByPath[existingMatch.activeNotePath])
            ? existingMatch.activeNotePath
            : imported.notePaths[0] || imported.basePaths[0]) || null;

        const nextVault: VaultInstanceState = {
          id: vaultId,
          name: imported.vaultName,
          mode: 'fallback-import',
          rootHandle: null,
          fileHandles: {},
          extraFolders: [],
          tree: imported.tree,
          notePaths: imported.notePaths,
          notesByPath: imported.notesByPath,
          basePaths: imported.basePaths,
          baseFilesByPath: imported.baseFilesByPath,
          activeNotePath: firstNote,
          addedAt: existingMatch?.addedAt ?? now,
          lastOpenedAt: now,
        };

        commitVaultStates((prev) => ({ ...prev, [vaultId]: nextVault }));
        setActiveVault(vaultId);
        if (firstNote) {
          ensureOrReplaceTab(vaultId, firstNote, 'new-tab');
        }

        onNotify?.(
          `Loaded ${imported.notePaths.length} note${
            imported.notePaths.length === 1 ? '' : 's'
          } from "${imported.vaultName}"`
        );
        onLogActivity?.(
          imported.vaultName,
          `Imported ${imported.notePaths.length} Markdown notes`
        );
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Could not read Markdown files from the selected folder.'
        );
      } finally {
        setIsScanning(false);
      }
    },
    [commitVaultStates, ensureOrReplaceTab, onLogActivity, onNotify, setActiveVault]
  );

  const switchVault = useCallback(
    async (vaultId: string) => {
      const target = vaultStatesRef.current[vaultId];
      if (!target) return;
      setError(null);
      setActiveVault(vaultId);

      const now = Date.now();
      updateSingleVault(vaultId, (curr) => ({ ...curr, lastOpenedAt: now }));

      if (target.rootHandle) {
        void saveVaultEntryToIDB({
          id: target.id,
          name: target.name,
          handle: target.rootHandle,
          addedAt: target.addedAt,
          lastOpenedAt: now,
        });
      }

      if (target.mode === 'needs-permission' && capabilities.canUseLiveFS) {
        await reconnectSavedVault(vaultId);
        return;
      }

      if (target.mode === 'live-fs' && target.activeNotePath) {
        ensureOrReplaceTab(vaultId, target.activeNotePath, 'new-tab');
        await loadNoteFromHandle(vaultId, target.activeNotePath, false);
      } else if (target.activeNotePath) {
        ensureOrReplaceTab(vaultId, target.activeNotePath, 'new-tab');
      }
    },
    [
      capabilities.canUseLiveFS,
      ensureOrReplaceTab,
      loadNoteFromHandle,
      reconnectSavedVault,
      setActiveVault,
      updateSingleVault,
    ]
  );

  const disconnectVault = useCallback(
    async (vaultId?: string) => {
      const targetId = vaultId || activeVaultIdRef.current;
      if (!targetId) return;
      const targetName = vaultStatesRef.current[targetId]?.name;

      // Cancel pending auto-save timers for this vault
      const prefix = `${targetId}::`;
      Object.entries(autoSaveTimersRef.current).forEach(([key, timerId]) => {
        if (key.startsWith(prefix)) {
          window.clearTimeout(timerId);
          delete autoSaveTimersRef.current[key];
        }
      });

      await removeVaultEntryFromIDB(targetId);

      const nextMap = { ...vaultStatesRef.current };
      delete nextMap[targetId];
      vaultStatesRef.current = nextMap;
      setVaultStates(nextMap);

      const remainingTabs = openTabsRef.current.filter(
        (t) => t.vaultId !== targetId
      );
      const nextActiveTab =
        remainingTabs.find((t) => t.id === activeTabIdRef.current)?.id ||
        remainingTabs[remainingTabs.length - 1]?.id ||
        null;
      commitTabs(remainingTabs, nextActiveTab);

      if (activeVaultIdRef.current === targetId) {
        const remaining = Object.values(nextMap).sort(
          (a, b) => b.lastOpenedAt - a.lastOpenedAt
        );
        setActiveVault(remaining[0]?.id || null);
      }

      setError(null);
      onNotify?.(
        targetName
          ? `Disconnected "${targetName}"`
          : 'Disconnected Obsidian vault'
      );
    },
    [onNotify, setActiveVault]
  );

  const refreshVaultFromDisk = useCallback(async () => {
    const vaultId = activeVaultIdRef.current;
    if (!vaultId) return;
    const curr = vaultStatesRef.current[vaultId];
    if (!curr || curr.mode !== 'live-fs' || !curr.rootHandle) return;
    const ok = await openAndScanRootHandle(
      vaultId,
      curr.rootHandle,
      curr.activeNotePath,
      curr.addedAt
    );
    if (ok) {
      onNotify?.(`Refreshed "${curr.name}" from disk`);
    }
  }, [onNotify, openAndScanRootHandle]);

  const selectNote = useCallback(
    async (path: string, vaultId?: string) => {
      const targetVaultId = vaultId || activeVaultIdRef.current;
      if (!targetVaultId) return;
      const targetVault = vaultStatesRef.current[targetVaultId];
      if (!targetVault) return;

      if (targetVaultId !== activeVaultIdRef.current) {
        setActiveVault(targetVaultId);
      }
      ensureOrReplaceTab(targetVaultId, path, 'replace');
      updateSingleVault(targetVaultId, (curr) => ({
        ...curr,
        activeNotePath: path,
        lastOpenedAt: Date.now(),
      }));
      if (targetVault.mode === 'live-fs') {
        await loadNoteFromHandle(targetVaultId, path, false);
      }
    },
    [ensureOrReplaceTab, loadNoteFromHandle, setActiveVault, updateSingleVault]
  );

  const openNoteInNewTab = useCallback(
    async (path: string, vaultId?: string) => {
      const targetVaultId = vaultId || activeVaultIdRef.current;
      if (!targetVaultId) return;
      const targetVault = vaultStatesRef.current[targetVaultId];
      if (!targetVault) return;

      if (targetVaultId !== activeVaultIdRef.current) {
        setActiveVault(targetVaultId);
      }
      ensureOrReplaceTab(targetVaultId, path, 'new-tab');
      updateSingleVault(targetVaultId, (curr) => ({
        ...curr,
        activeNotePath: path,
        lastOpenedAt: Date.now(),
      }));
      if (targetVault.mode === 'live-fs') {
        await loadNoteFromHandle(targetVaultId, path, false);
      }
    },
    [ensureOrReplaceTab, loadNoteFromHandle, setActiveVault, updateSingleVault]
  );

  const activateTab = useCallback(
    async (tabId: string) => {
      const tab = openTabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      const targetVault = vaultStatesRef.current[tab.vaultId];
      if (!targetVault) return;

      commitTabs(openTabsRef.current, tab.id);
      if (tab.vaultId !== activeVaultIdRef.current) {
        setActiveVault(tab.vaultId);
      }
      updateSingleVault(tab.vaultId, (curr) => ({
        ...curr,
        activeNotePath: tab.path,
        lastOpenedAt: Date.now(),
      }));
      if (targetVault.mode === 'live-fs') {
        await loadNoteFromHandle(tab.vaultId, tab.path, false);
      }
    },
    [commitTabs, loadNoteFromHandle, setActiveVault, updateSingleVault]
  );

  const closeTab = useCallback(
    (tabId: string) => {
      const idx = openTabsRef.current.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      const nextTabs = openTabsRef.current.filter((t) => t.id !== tabId);

      if (activeTabIdRef.current !== tabId) {
        commitTabs(nextTabs, activeTabIdRef.current);
        return;
      }

      const fallbackTab =
        nextTabs[Math.min(idx, nextTabs.length - 1)] || null;
      commitTabs(nextTabs, fallbackTab ? fallbackTab.id : null);

      if (fallbackTab) {
        if (fallbackTab.vaultId !== activeVaultIdRef.current) {
          setActiveVault(fallbackTab.vaultId);
        }
        updateSingleVault(fallbackTab.vaultId, (curr) => ({
          ...curr,
          activeNotePath: fallbackTab.path,
        }));
        const targetVault = vaultStatesRef.current[fallbackTab.vaultId];
        if (targetVault?.mode === 'live-fs') {
          void loadNoteFromHandle(fallbackTab.vaultId, fallbackTab.path, false);
        }
      } else if (activeVaultIdRef.current) {
        updateSingleVault(activeVaultIdRef.current, (curr) => ({
          ...curr,
          activeNotePath: null,
        }));
      }
    },
    [commitTabs, loadNoteFromHandle, setActiveVault, updateSingleVault]
  );

  const deselectNote = useCallback(() => {
    const vaultId = activeVaultIdRef.current;
    commitTabs(openTabsRef.current, null);
    if (!vaultId) return;
    updateSingleVault(vaultId, (curr) => ({
      ...curr,
      activeNotePath: null,
    }));
  }, [commitTabs, updateSingleVault]);

  const saveNoteNow = useCallback(
    async (path: string, explicitVaultId?: string) => {
      const vaultId = explicitVaultId || activeVaultIdRef.current;
      if (!vaultId) return;
      const vault = vaultStatesRef.current[vaultId];
      if (!vault) return;

      if (path.toLowerCase().endsWith('.base')) {
        const baseRec = vault.baseFilesByPath[path];
        if (!baseRec) return;
        const timerKey = makeTimerKey(vaultId, path);
        if (autoSaveTimersRef.current[timerKey]) {
          window.clearTimeout(autoSaveTimersRef.current[timerKey]);
          delete autoSaveTimersRef.current[timerKey];
        }
        if (vault.mode === 'fallback-import') {
          const blob = new Blob([baseRec.rawContent], {
            type: 'text/yaml;charset=utf-8',
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${baseRec.title}.base`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          onNotify?.(`Downloaded "${baseRec.title}.base"`);
          return;
        }
        const handle = vault.fileHandles[path];
        if (!handle) return;
        updateSingleVault(vaultId, (curr) =>
          curr.baseFilesByPath[path]
            ? {
                ...curr,
                baseFilesByPath: {
                  ...curr.baseFilesByPath,
                  [path]: { ...curr.baseFilesByPath[path], isSaving: true },
                },
              }
            : curr
        );
        try {
          const snapshot = baseRec.rawContent;
          const updatedMtime = await writeMarkdownToHandle(handle, snapshot);
          const nowIso = new Date().toISOString();
          updateSingleVault(vaultId, (curr) => {
            const currentBase = curr.baseFilesByPath[path];
            if (!currentBase) return curr;
            const stillMatches = currentBase.rawContent === snapshot;
            return {
              ...curr,
              baseFilesByPath: {
                ...curr.baseFilesByPath,
                [path]: {
                  ...currentBase,
                  isSaving: false,
                  dirty: stillMatches ? false : currentBase.dirty,
                  lastSavedAt: nowIso,
                  lastModified: updatedMtime,
                },
              },
            };
          });
        } catch (err) {
          updateSingleVault(vaultId, (curr) =>
            curr.baseFilesByPath[path]
              ? {
                  ...curr,
                  baseFilesByPath: {
                    ...curr.baseFilesByPath,
                    [path]: { ...curr.baseFilesByPath[path], isSaving: false },
                  },
                }
              : curr
          );
          setError(
            err instanceof Error
              ? `Failed to save "${path}": ${err.message}`
              : `Failed to save "${path}".`
          );
        }
        return;
      }

      const note = vault?.notesByPath[path];
      if (!note) return;

      const timerKey = makeTimerKey(vaultId, path);
      if (autoSaveTimersRef.current[timerKey]) {
        window.clearTimeout(autoSaveTimersRef.current[timerKey]);
        delete autoSaveTimersRef.current[timerKey];
      }

      if (vault.mode === 'fallback-import') {
        downloadMarkdownFile(note.title, note.rawMarkdown);
        const nowIso = new Date().toISOString();
        updateSingleVault(vaultId, (curr) =>
          curr.notesByPath[path]
            ? {
                ...curr,
                notesByPath: {
                  ...curr.notesByPath,
                  [path]: {
                    ...curr.notesByPath[path],
                    dirty: false,
                    lastSavedAt: nowIso,
                  },
                },
              }
            : curr
        );
        onNotify?.(`Downloaded "${note.title}.md"`);
        return;
      }

      const handle = vault.fileHandles[path];
      if (!handle) {
        setError(
          `File handle not found for "${path}". Try refreshing the vault.`
        );
        return;
      }

      updateSingleVault(vaultId, (curr) =>
        curr.notesByPath[path]
          ? {
              ...curr,
              notesByPath: {
                ...curr.notesByPath,
                [path]: { ...curr.notesByPath[path], isSaving: true },
              },
            }
          : curr
      );

      try {
        const snapshotRaw = note.rawMarkdown;
        const updatedMtime = await writeMarkdownToHandle(handle, snapshotRaw);
        const nowIso = new Date().toISOString();
        updateSingleVault(vaultId, (curr) => {
          const currentNote = curr.notesByPath[path];
          if (!currentNote) return curr;
          const stillMatches = currentNote.rawMarkdown === snapshotRaw;
          return {
            ...curr,
            notesByPath: {
              ...curr.notesByPath,
              [path]: {
                ...currentNote,
                isSaving: false,
                dirty: stillMatches ? false : currentNote.dirty,
                lastSavedAt: nowIso,
                lastModified: updatedMtime,
              },
            },
          };
        });
      } catch (err) {
        updateSingleVault(vaultId, (curr) =>
          curr.notesByPath[path]
            ? {
                ...curr,
                notesByPath: {
                  ...curr.notesByPath,
                  [path]: { ...curr.notesByPath[path], isSaving: false },
                },
              }
            : curr
        );
        setError(
          err instanceof Error
            ? `Failed to save "${path}": ${err.message}`
            : `Failed to save "${path}".`
        );
      }
    },
    [onNotify, updateSingleVault]
  );

  const scheduleAutoSave = useCallback(
    (vaultId: string, path: string) => {
      const vault = vaultStatesRef.current[vaultId];
      if (!autoSave || !vault || vault.mode !== 'live-fs') return;
      const timerKey = makeTimerKey(vaultId, path);
      if (autoSaveTimersRef.current[timerKey]) {
        window.clearTimeout(autoSaveTimersRef.current[timerKey]);
      }
      autoSaveTimersRef.current[timerKey] = window.setTimeout(() => {
        delete autoSaveTimersRef.current[timerKey];
        void saveNoteNow(path, vaultId);
      }, 700);
    },
    [autoSave, saveNoteNow]
  );

  // Clean up pending timers on unmount
  useEffect(() => {
    return () => {
      Object.values(autoSaveTimersRef.current).forEach((id) =>
        window.clearTimeout(id)
      );
    };
  }, []);

  const updateNoteBlocks = useCallback(
    (path: string, nextBlocks: DocBlock[]) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      updateSingleVault(vaultId, (curr) => {
        const note = curr.notesByPath[path];
        if (!note) return curr;
        const nextRaw = blocksToMarkdown(nextBlocks, note.frontmatter);
        const rebuilt = buildNoteRecordFromMarkdown(
          path,
          nextRaw,
          note.lastModified,
          {
            dirty: true,
            lastSavedAt: note.lastSavedAt,
          }
        );
        return {
          ...curr,
          notesByPath: {
            ...curr.notesByPath,
            [path]: {
              ...rebuilt,
              // Preserve live block IDs so cursor/focus in BlockEditor never jumps
              blocks: nextBlocks,
            },
          },
        };
      });
      scheduleAutoSave(vaultId, path);
    },
    [scheduleAutoSave, updateSingleVault]
  );

  const updateNoteRawMarkdown = useCallback(
    (path: string, nextRaw: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      updateSingleVault(vaultId, (curr) => {
        const note = curr.notesByPath[path];
        if (!note) return curr;
        const rebuilt = buildNoteRecordFromMarkdown(
          path,
          nextRaw,
          note.lastModified,
          {
            dirty: true,
            lastSavedAt: note.lastSavedAt,
          }
        );
        return {
          ...curr,
          notesByPath: {
            ...curr.notesByPath,
            [path]: rebuilt,
          },
        };
      });
      scheduleAutoSave(vaultId, path);
    },
    [scheduleAutoSave, updateSingleVault]
  );

  const reloadNoteFromDisk = useCallback(
    async (path: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      const curr = vaultStatesRef.current[vaultId];
      if (!curr || curr.mode !== 'live-fs') return;
      const reloaded = await loadNoteFromHandle(vaultId, path, true);
      if (reloaded) {
        onNotify?.(`Reloaded "${reloaded.title}" from disk`);
      }
    },
    [loadNoteFromHandle, onNotify]
  );

  const createNote = useCallback(
    async (folderPath: string, name: string): Promise<string | null> => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return null;
      const curr = vaultStatesRef.current[vaultId];
      if (!curr) return null;

      const parsed = parseNestedNoteInput(folderPath, name);
      if (!parsed.noteName) return null;

      const targetPath = parsed.folderPath
        ? `${parsed.folderPath}/${parsed.noteName}.md`
        : `${parsed.noteName}.md`;

      if (curr.notesByPath[targetPath] || curr.fileHandles[targetPath]) {
        updateSingleVault(vaultId, (v) => ({ ...v, activeNotePath: targetPath }));
        if (curr.mode === 'live-fs') {
          await loadNoteFromHandle(vaultId, targetPath, false);
        }
        onNotify?.(`Opened existing note "${targetPath}"`);
        return targetPath;
      }

      const initialContent = '';
      const now = Date.now();

      if (curr.mode === 'live-fs' && curr.rootHandle) {
        try {
          const created = await createNoteOnDisk(
            curr.rootHandle,
            parsed.folderPath,
            parsed.noteName,
            initialContent
          );
          const record = buildNoteRecordFromMarkdown(
            created.path,
            initialContent,
            created.lastModified,
            {
              dirty: false,
              lastSavedAt: new Date(created.lastModified).toISOString(),
            }
          );
          const scanned = await scanVaultDirectoryHandle(curr.rootHandle);
          updateSingleVault(vaultId, (v) => ({
            ...v,
            fileHandles: scanned.fileHandles,
            tree: scanned.tree,
            notePaths: scanned.notePaths,
            basePaths: scanned.basePaths,
            notesByPath: { ...v.notesByPath, [created.path]: record },
            activeNotePath: created.path,
          }));
          ensureOrReplaceTab(vaultId, created.path, 'new-tab');
          onNotify?.(`Created "${created.path}"`);
          onLogActivity?.(curr.name || 'Obsidian', `Created note "${created.path}"`);
          return created.path;
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to create note on disk.'
          );
          return null;
        }
      }

      // Fallback in-memory mode
      const record = buildNoteRecordFromMarkdown(targetPath, initialContent, now, {
        dirty: true,
        lastSavedAt: null,
      });
      updateSingleVault(vaultId, (v) => {
        const nextPaths = Array.from(new Set([...v.notePaths, targetPath])).sort(
          (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })
        );
        const nextFolders = parsed.folderPath
          ? Array.from(new Set([...v.extraFolders, parsed.folderPath]))
          : v.extraFolders;
        return {
          ...v,
          extraFolders: nextFolders,
          notePaths: nextPaths,
          notesByPath: { ...v.notesByPath, [targetPath]: record },
          tree: buildVaultTreeFromPaths([...nextPaths, ...v.basePaths], nextFolders),
          activeNotePath: targetPath,
        };
      });
      ensureOrReplaceTab(vaultId, targetPath, 'new-tab');
      onNotify?.(`Created "${targetPath}"`);
      return targetPath;
    },
    [ensureOrReplaceTab, loadNoteFromHandle, onLogActivity, onNotify, updateSingleVault]
  );

  const createFolder = useCallback(
    async (parentFolderPath: string, name: string): Promise<string | null> => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return null;
      const curr = vaultStatesRef.current[vaultId];
      if (!curr) return null;

      const cleanParent = parentFolderPath.replace(/^\/+|\/+$/g, '');
      const segments = name
        .replace(/\\/g, '/')
        .split('/')
        .map(sanitizeFolderSegment)
        .filter((s) => s && s !== '.' && s !== '..');
      if (segments.length === 0) return null;

      const relPath = [
        ...(cleanParent ? cleanParent.split('/').filter(Boolean) : []),
        ...segments,
      ].join('/');

      if (curr.mode === 'live-fs' && curr.rootHandle) {
        try {
          let runningParent = cleanParent;
          for (const seg of segments) {
            await createFolderOnDisk(curr.rootHandle, runningParent, seg);
            runningParent = runningParent ? `${runningParent}/${seg}` : seg;
          }
          const scanned = await scanVaultDirectoryHandle(curr.rootHandle);
          updateSingleVault(vaultId, (v) => ({
            ...v,
            fileHandles: scanned.fileHandles,
            tree: scanned.tree,
            notePaths: scanned.notePaths,
            basePaths: scanned.basePaths,
          }));
          onNotify?.(`Created folder "${relPath}"`);
          return relPath;
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to create folder on disk.'
          );
          return null;
        }
      }

      updateSingleVault(vaultId, (v) => {
        const nextFolders = Array.from(new Set([...v.extraFolders, relPath]));
        return {
          ...v,
          extraFolders: nextFolders,
          tree: buildVaultTreeFromPaths([...v.notePaths, ...v.basePaths], nextFolders),
        };
      });
      onNotify?.(`Created folder "${relPath}"`);
      return relPath;
    },
    [onNotify, updateSingleVault]
  );

  const renameNote = useCallback(
    async (oldPath: string, newBaseName: string): Promise<string | null> => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return null;
      const curr = vaultStatesRef.current[vaultId];
      if (!curr) return null;

      const parsed = parseNestedNoteInput(getParentFolderPath(oldPath), newBaseName);
      if (!parsed.noteName) return null;
      const existing = curr.notesByPath[oldPath];
      const currentContent = existing?.rawMarkdown ?? '';
      const parent = getParentFolderPath(oldPath);
      const nextPath = parent
        ? `${parent}/${parsed.noteName}.md`
        : `${parsed.noteName}.md`;
      if (nextPath === oldPath) return oldPath;

      if (curr.mode === 'live-fs' && curr.rootHandle) {
        try {
          const renamed = await renameNoteOnDisk(
            curr.rootHandle,
            oldPath,
            parsed.noteName,
            currentContent
          );
          const updatedRecord = buildNoteRecordFromMarkdown(
            renamed.newPath,
            currentContent,
            renamed.lastModified,
            {
              dirty: false,
              lastSavedAt: new Date(renamed.lastModified).toISOString(),
            }
          );
          const scanned = await scanVaultDirectoryHandle(curr.rootHandle);
          updateSingleVault(vaultId, (v) => {
            const nextNotes = { ...v.notesByPath };
            delete nextNotes[oldPath];
            nextNotes[renamed.newPath] = updatedRecord;
            return {
              ...v,
              fileHandles: scanned.fileHandles,
              tree: scanned.tree,
              notePaths: scanned.notePaths,
              basePaths: scanned.basePaths,
              notesByPath: nextNotes,
              activeNotePath:
                v.activeNotePath === oldPath ? renamed.newPath : v.activeNotePath,
            };
          });
          const updatedTabs = openTabsRef.current.map((t) =>
            t.vaultId === vaultId && t.path === oldPath
              ? { ...t, path: renamed.newPath }
              : t
          );
          commitTabs(updatedTabs, activeTabIdRef.current);
          onNotify?.(`Renamed to "${parsed.noteName}.md"`);
          return renamed.newPath;
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to rename note on disk.'
          );
          return null;
        }
      }

      // Fallback mode
      const updatedRecord = buildNoteRecordFromMarkdown(
        nextPath,
        currentContent,
        Date.now(),
        { dirty: true, lastSavedAt: existing?.lastSavedAt ?? null }
      );
      updateSingleVault(vaultId, (v) => {
        const nextPaths = v.notePaths
          .map((p) => (p === oldPath ? nextPath : p))
          .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        const nextNotes = { ...v.notesByPath };
        delete nextNotes[oldPath];
        nextNotes[nextPath] = updatedRecord;
        return {
          ...v,
          notePaths: nextPaths,
          notesByPath: nextNotes,
          tree: buildVaultTreeFromPaths([...nextPaths, ...v.basePaths], v.extraFolders),
          activeNotePath:
            v.activeNotePath === oldPath ? nextPath : v.activeNotePath,
        };
      });
      const updatedTabs = openTabsRef.current.map((t) =>
        t.vaultId === vaultId && t.path === oldPath
          ? { ...t, path: nextPath }
          : t
      );
      commitTabs(updatedTabs, activeTabIdRef.current);
      onNotify?.(`Renamed to "${parsed.noteName}.md"`);
      return nextPath;
    },
    [commitTabs, onNotify, updateSingleVault]
  );

  const deleteNote = useCallback(
    async (path: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      const curr = vaultStatesRef.current[vaultId];
      if (!curr) return;

      const timerKey = makeTimerKey(vaultId, path);
      if (autoSaveTimersRef.current[timerKey]) {
        window.clearTimeout(autoSaveTimersRef.current[timerKey]);
        delete autoSaveTimersRef.current[timerKey];
      }

      if (curr.mode === 'live-fs' && curr.rootHandle) {
        try {
          await deleteNoteOnDisk(curr.rootHandle, path);
          const scanned = await scanVaultDirectoryHandle(curr.rootHandle);
          updateSingleVault(vaultId, (v) => {
            const nextNotes = { ...v.notesByPath };
            delete nextNotes[path];
            const nextBases = { ...v.baseFilesByPath };
            delete nextBases[path];
            return {
              ...v,
              fileHandles: scanned.fileHandles,
              tree: scanned.tree,
              notePaths: scanned.notePaths,
              basePaths: scanned.basePaths,
              notesByPath: nextNotes,
              baseFilesByPath: nextBases,
              activeNotePath:
                v.activeNotePath === path
                  ? scanned.notePaths[0] || scanned.basePaths[0] || null
                  : v.activeNotePath,
            };
          });
          const closingTab = openTabsRef.current.find(
            (t) => t.vaultId === vaultId && t.path === path
          );
          if (closingTab) {
            closeTab(closingTab.id);
          }
          onNotify?.(`Deleted "${getNoteBaseName(path)}.md"`);
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to delete note from disk.'
          );
        }
        return;
      }

      updateSingleVault(vaultId, (v) => {
        const isBase = path.toLowerCase().endsWith('.base');
        const nextPaths = isBase ? v.notePaths : v.notePaths.filter((p) => p !== path);
        const nextBasePaths = isBase
          ? v.basePaths.filter((p) => p !== path)
          : v.basePaths;
        const nextNotes = { ...v.notesByPath };
        delete nextNotes[path];
        const nextBases = { ...v.baseFilesByPath };
        delete nextBases[path];
        return {
          ...v,
          notePaths: nextPaths,
          basePaths: nextBasePaths,
          notesByPath: nextNotes,
          baseFilesByPath: nextBases,
          tree: buildVaultTreeFromPaths([...nextPaths, ...nextBasePaths], v.extraFolders),
          activeNotePath:
            v.activeNotePath === path
              ? nextPaths[0] || nextBasePaths[0] || null
              : v.activeNotePath,
        };
      });
      const closingTab = openTabsRef.current.find(
        (t) => t.vaultId === vaultId && t.path === path
      );
      if (closingTab) {
        closeTab(closingTab.id);
      }
      onNotify?.(`Removed "${getNoteBaseName(path)}.md"`);
    },
    [closeTab, onNotify, updateSingleVault]
  );

  const addTagToNote = useCallback(
    (path: string, tag: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      let changed = false;
      updateSingleVault(vaultId, (curr) => {
        const note = curr.notesByPath[path];
        if (!note) return curr;
        const nextRaw = updateMarkdownNoteTags(note.rawMarkdown, { add: tag });
        if (nextRaw === note.rawMarkdown) return curr;
        changed = true;
        const rebuilt = buildNoteRecordFromMarkdown(
          path,
          nextRaw,
          note.lastModified,
          { dirty: true, lastSavedAt: note.lastSavedAt }
        );
        return {
          ...curr,
          notesByPath: {
            ...curr.notesByPath,
            [path]: {
              ...rebuilt,
              blocks: note.blocks,
            },
          },
        };
      });
      if (changed) {
        scheduleAutoSave(vaultId, path);
      }
    },
    [scheduleAutoSave, updateSingleVault]
  );

  const removeTagFromNote = useCallback(
    (path: string, tag: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      let changed = false;
      updateSingleVault(vaultId, (curr) => {
        const note = curr.notesByPath[path];
        if (!note) return curr;
        const nextRaw = updateMarkdownNoteTags(note.rawMarkdown, { remove: tag });
        if (nextRaw === note.rawMarkdown) return curr;
        changed = true;
        const prevBody = splitFrontmatter(note.rawMarkdown).body;
        const nextBody = splitFrontmatter(nextRaw).body;
        const rebuilt = buildNoteRecordFromMarkdown(
          path,
          nextRaw,
          note.lastModified,
          { dirty: true, lastSavedAt: note.lastSavedAt }
        );
        return {
          ...curr,
          notesByPath: {
            ...curr.notesByPath,
            [path]: {
              ...rebuilt,
              blocks: prevBody === nextBody ? note.blocks : rebuilt.blocks,
            },
          },
        };
      });
      if (changed) {
        scheduleAutoSave(vaultId, path);
      }
    },
    [scheduleAutoSave, updateSingleVault]
  );

  const updateNoteProperty = useCallback(
    (path: string, key: string, value: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      let changed = false;
      updateSingleVault(vaultId, (curr) => {
        const note = curr.notesByPath[path];
        if (!note) return curr;
        const nextRaw = updateMarkdownFrontmatterProperty(
          note.rawMarkdown,
          key,
          value
        );
        if (nextRaw === note.rawMarkdown) return curr;
        changed = true;
        const rebuilt = buildNoteRecordFromMarkdown(
          path,
          nextRaw,
          note.lastModified,
          { dirty: true, lastSavedAt: note.lastSavedAt }
        );
        return {
          ...curr,
          notesByPath: {
            ...curr.notesByPath,
            [path]: {
              ...rebuilt,
              blocks: note.blocks,
            },
          },
        };
      });
      if (changed) {
        scheduleAutoSave(vaultId, path);
      }
    },
    [scheduleAutoSave, updateSingleVault]
  );

  const createBaseFile = useCallback(
    async (
      folderPath: string,
      name: string,
      initialContent = DEFAULT_OBSIDIAN_BASE_YAML
    ): Promise<string | null> => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return null;
      const curr = vaultStatesRef.current[vaultId];
      if (!curr) return null;

      const parsed = parseNestedNoteInput(folderPath, name.replace(/\.base$/i, ''));
      const cleanName = parsed.noteName || 'Database';
      const targetPath = parsed.folderPath
        ? `${parsed.folderPath}/${cleanName}.base`
        : `${cleanName}.base`;

      if (curr.baseFilesByPath[targetPath] || curr.fileHandles[targetPath]) {
        updateSingleVault(vaultId, (v) => ({ ...v, activeNotePath: targetPath }));
        ensureOrReplaceTab(vaultId, targetPath, 'replace');
        onNotify?.(`Opened existing database "${targetPath}"`);
        return targetPath;
      }

      const now = Date.now();
      if (curr.mode === 'live-fs' && curr.rootHandle) {
        try {
          const created = await createBaseOnDisk(
            curr.rootHandle,
            parsed.folderPath,
            cleanName,
            initialContent
          );
          const baseRec: ObsidianBaseRecord = {
            path: created.path,
            title: cleanName,
            rawContent: initialContent,
            dirty: false,
            isSaving: false,
            lastSavedAt: new Date(created.lastModified).toISOString(),
            lastModified: created.lastModified,
          };
          const scanned = await scanVaultDirectoryHandle(curr.rootHandle);
          updateSingleVault(vaultId, (v) => ({
            ...v,
            fileHandles: scanned.fileHandles,
            tree: scanned.tree,
            notePaths: scanned.notePaths,
            basePaths: scanned.basePaths,
            baseFilesByPath: {
              ...v.baseFilesByPath,
              ...scanned.baseFilesByPath,
              [created.path]: baseRec,
            },
            activeNotePath: created.path,
          }));
          ensureOrReplaceTab(vaultId, created.path, 'new-tab');
          onNotify?.(`Created database "${created.path}"`);
          onLogActivity?.(curr.name || 'Obsidian', `Created base "${created.path}"`);
          return created.path;
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to create .base file on disk.'
          );
          return null;
        }
      }

      const baseRec: ObsidianBaseRecord = {
        path: targetPath,
        title: cleanName,
        rawContent: initialContent,
        dirty: true,
        isSaving: false,
        lastSavedAt: null,
        lastModified: now,
      };
      updateSingleVault(vaultId, (v) => {
        const nextBasePaths = Array.from(new Set([...v.basePaths, targetPath])).sort(
          (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })
        );
        const nextFolders = parsed.folderPath
          ? Array.from(new Set([...v.extraFolders, parsed.folderPath]))
          : v.extraFolders;
        return {
          ...v,
          extraFolders: nextFolders,
          basePaths: nextBasePaths,
          baseFilesByPath: { ...v.baseFilesByPath, [targetPath]: baseRec },
          tree: buildVaultTreeFromPaths(
            [...v.notePaths, ...nextBasePaths],
            nextFolders
          ),
          activeNotePath: targetPath,
        };
      });
      ensureOrReplaceTab(vaultId, targetPath, 'new-tab');
      onNotify?.(`Created database "${targetPath}"`);
      return targetPath;
    },
    [ensureOrReplaceTab, onLogActivity, onNotify, updateSingleVault]
  );

  const updateBaseRaw = useCallback(
    (path: string, nextRaw: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      updateSingleVault(vaultId, (curr) => {
        const baseRec = curr.baseFilesByPath[path];
        if (!baseRec) return curr;
        return {
          ...curr,
          baseFilesByPath: {
            ...curr.baseFilesByPath,
            [path]: {
              ...baseRec,
              rawContent: nextRaw,
              dirty: true,
            },
          },
        };
      });
      scheduleAutoSave(vaultId, path);
    },
    [scheduleAutoSave, updateSingleVault]
  );

  const saveBaseNow = useCallback(
    async (path: string) => {
      await saveNoteNow(path);
    },
    [saveNoteNow]
  );

  const downloadNote = useCallback(
    (path: string) => {
      const vaultId = activeVaultIdRef.current;
      if (!vaultId) return;
      const note = vaultStatesRef.current[vaultId]?.notesByPath[path];
      if (!note) return;
      downloadMarkdownFile(note.title, note.rawMarkdown);
      onNotify?.(`Exported "${note.title}.md"`);
    },
    [onNotify]
  );

  const activeVault = activeVaultId ? vaultStates[activeVaultId] || null : null;
  const mode: ObsidianConnectionMode = activeVault?.mode || 'disconnected';
  const vaultName = activeVault?.name || null;
  const tree = activeVault?.tree || [];
  const notePaths = activeVault?.notePaths || [];
  const notesByPath = activeVault?.notesByPath || {};
  const basePaths = activeVault?.basePaths || [];
  const baseFilesByPath = activeVault?.baseFilesByPath || {};
  const activeNotePath = activeVault?.activeNotePath || null;

  const folderPaths = useMemo(() => collectFolderPaths(tree), [tree]);

  const resolveWikilink = useCallback(
    (target: string): string | null => {
      const noteHit = resolveWikilinkPath(target, notePaths);
      if (noteHit) return noteHit;
      const clean = target.split('#')[0].split('|')[0].trim().toLowerCase();
      if (!clean) return null;
      const withExt = clean.endsWith('.base') ? clean : `${clean}.base`;
      const baseHit = basePaths.find((bp) => {
        const lower = bp.toLowerCase();
        const fileName = lower.split('/').pop() || lower;
        return lower === withExt || fileName === withExt || lower === clean;
      });
      return baseHit || null;
    },
    [basePaths, notePaths]
  );

  const openOrCreateWikilink = useCallback(
    async (target: string) => {
      const existingPath = resolveWikilink(target);
      if (existingPath) {
        await selectNote(existingPath);
        return;
      }
      const slashIdx = target.lastIndexOf('/');
      const folder = slashIdx === -1 ? '' : target.slice(0, slashIdx);
      const name = slashIdx === -1 ? target : target.slice(slashIdx + 1);
      await createNote(folder, name);
    },
    [createNote, resolveWikilink, selectNote]
  );

  const { allTags, tagCounts } = useMemo(() => {
    const seen = new Map<string, string>();
    const counts: Record<string, number> = {};
    Object.values(notesByPath).forEach((note) => {
      note.tags.forEach((t) => {
        const key = t.toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, t);
        }
        const canonical = seen.get(key)!;
        counts[canonical] = (counts[canonical] || 0) + 1;
      });
    });
    const sorted = Array.from(seen.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' })
    );
    return { allTags: sorted, tagCounts: counts };
  }, [notesByPath]);

  const backlinkIndex = useMemo(
    () => buildBacklinkIndex(notesByPath, notePaths),
    [notesByPath, notePaths]
  );

  const backlinksForActive = useMemo(
    () => (activeNotePath ? backlinkIndex[activeNotePath] || [] : []),
    [activeNotePath, backlinkIndex]
  );

  const activeNote =
    activeNotePath && !activeNotePath.toLowerCase().endsWith('.base')
      ? notesByPath[activeNotePath] || null
      : null;

  const activeBase =
    activeNotePath && activeNotePath.toLowerCase().endsWith('.base')
      ? baseFilesByPath[activeNotePath] || null
      : null;

  const dirtyNotesCount = useMemo(
    () => Object.values(notesByPath).filter((n) => n.dirty).length,
    [notesByPath]
  );

  const vaults = useMemo<ObsidianVaultSummary[]>(() => {
    return Object.values(vaultStates)
      .map((v) => ({
        id: v.id,
        name: v.name,
        mode: v.mode,
        noteCount: v.notePaths.length,
        folderCount: countFoldersInTree(v.tree),
        dirtyCount: Object.values(v.notesByPath).filter((n) => n.dirty).length,
        addedAt: v.addedAt,
        lastOpenedAt: v.lastOpenedAt,
      }))
      .sort((a, b) => a.addedAt - b.addedAt);
  }, [vaultStates]);

  const totalNoteCount = useMemo(
    () => vaults.reduce((sum, v) => sum + v.noteCount, 0),
    [vaults]
  );

  const totalDirtyCount = useMemo(
    () => vaults.reduce((sum, v) => sum + v.dirtyCount, 0),
    [vaults]
  );

  const quickSearchNotes = useMemo<ObsidianQuickSearchNote[]>(() => {
    const all: ObsidianQuickSearchNote[] = [];
    Object.values(vaultStates).forEach((v) => {
      v.notePaths.forEach((p) => {
        all.push({
          path: p,
          title: getNoteBaseName(p),
          folder: getParentFolderPath(p) || v.name || 'Obsidian Vault',
          tags: v.notesByPath[p]?.tags || [],
          vaultId: v.id,
          vaultName: v.name,
        });
      });
      v.basePaths.forEach((bp) => {
        const title = bp.split('/').pop()?.replace(/\.base$/i, '') || bp;
        all.push({
          path: bp,
          title: `${title}.base`,
          folder: getParentFolderPath(bp) || v.name || 'Obsidian Vault',
          tags: ['database'],
          vaultId: v.id,
          vaultName: v.name,
        });
      });
    });
    return all;
  }, [vaultStates]);

  const getTabNoteMeta = useCallback(
    (tab: ObsidianOpenTab) => {
      const targetVault = vaultStates[tab.vaultId];
      if (tab.path.toLowerCase().endsWith('.base')) {
        const baseRec = targetVault?.baseFilesByPath[tab.path];
        return {
          title: `${baseRec?.title || tab.path.replace(/\.base$/i, '')}.base`,
          vaultName: targetVault?.name || 'Vault',
          dirty: Boolean(baseRec?.dirty),
        };
      }
      const note = targetVault?.notesByPath[tab.path];
      return {
        title: note?.title || getNoteBaseName(tab.path),
        vaultName: targetVault?.name || 'Vault',
        dirty: Boolean(note?.dirty),
      };
    },
    [vaultStates]
  );

  return {
    activeVaultId,
    vaults,
    mode,
    vaultName,
    tree,
    folderPaths,
    notePaths,
    notesByPath,
    basePaths,
    baseFilesByPath,
    activeNotePath,
    activeNote,
    activeBase,
    isScanning,
    isLoadingNote,
    error,
    clearError,
    autoSave,
    toggleAutoSave,
    capabilities,
    allTags,
    tagCounts,
    backlinksForActive,
    dirtyNotesCount,
    totalNoteCount,
    totalDirtyCount,
    quickSearchNotes,
    openTabs,
    activeTabId,
    connectLiveVault,
    reconnectSavedVault,
    importFallbackFolder,
    switchVault,
    disconnectVault,
    refreshVaultFromDisk,
    selectNote,
    openNoteInNewTab,
    activateTab,
    closeTab,
    getTabNoteMeta,
    deselectNote,
    updateNoteBlocks,
    updateNoteRawMarkdown,
    addTagToNote,
    removeTagFromNote,
    updateNoteProperty,
    createBaseFile,
    updateBaseRaw,
    saveBaseNow,
    saveNoteNow,
    reloadNoteFromDisk,
    createNote,
    createFolder,
    renameNote,
    deleteNote,
    downloadNote,
    openOrCreateWikilink,
    resolveWikilink,
  };
}
