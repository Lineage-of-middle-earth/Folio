import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DocBlock,
  ObsidianBacklinkEntry,
  ObsidianConnectionMode,
  ObsidianNoteRecord,
  ObsidianQuickSearchNote,
  ObsidianVaultNode,
} from '../types/workspace';
import {
  FSDirectoryHandle,
  FSFileHandle,
  buildVaultTreeFromPaths,
  clearVaultHandleFromIDB,
  createFolderOnDisk,
  createNoteOnDisk,
  deleteNoteOnDisk,
  downloadMarkdownFile,
  getFileSystemCapabilities,
  importObsidianVaultFromFileList,
  loadVaultHandleFromIDB,
  pickLocalObsidianVault,
  queryVaultPermission,
  readMarkdownFromHandle,
  renameNoteOnDisk,
  requestVaultPermission,
  sanitizeFileName,
  saveVaultHandleToIDB,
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
} from '../lib/obsidianMarkdown';

const AUTOSAVE_PREF_KEY = 'folio_obsidian_autosave_v1';

interface UseObsidianVaultOptions {
  initialNotePath?: string | null;
  onNotify?: (message: string) => void;
  onLogActivity?: (title: string, action: string) => void;
}

export interface ObsidianVaultController {
  mode: ObsidianConnectionMode;
  vaultName: string | null;
  tree: ObsidianVaultNode[];
  notePaths: string[];
  notesByPath: Record<string, ObsidianNoteRecord>;
  activeNotePath: string | null;
  activeNote: ObsidianNoteRecord | null;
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
  backlinksForActive: ObsidianBacklinkEntry[];
  dirtyNotesCount: number;
  quickSearchNotes: ObsidianQuickSearchNote[];
  connectLiveVault: () => Promise<boolean>;
  reconnectSavedVault: () => Promise<boolean>;
  importFallbackFolder: (files: FileList) => Promise<void>;
  disconnectVault: () => Promise<void>;
  refreshVaultFromDisk: () => Promise<void>;
  selectNote: (path: string) => Promise<void>;
  updateNoteBlocks: (path: string, nextBlocks: DocBlock[]) => void;
  updateNoteRawMarkdown: (path: string, nextRaw: string) => void;
  saveNoteNow: (path: string) => Promise<void>;
  reloadNoteFromDisk: (path: string) => Promise<void>;
  createNote: (folderPath: string, name: string) => Promise<string | null>;
  createFolder: (parentFolderPath: string, name: string) => Promise<void>;
  renameNote: (oldPath: string, newBaseName: string) => Promise<string | null>;
  deleteNote: (path: string) => Promise<void>;
  downloadNote: (path: string) => void;
  openOrCreateWikilink: (target: string) => Promise<void>;
  resolveWikilink: (target: string) => string | null;
}

export function useObsidianVault({
  initialNotePath = null,
  onNotify,
  onLogActivity,
}: UseObsidianVaultOptions = {}): ObsidianVaultController {
  const capabilities = useMemo(() => getFileSystemCapabilities(), []);

  const [mode, setMode] = useState<ObsidianConnectionMode>('disconnected');
  const [vaultName, setVaultName] = useState<string | null>(null);
  const [tree, setTree] = useState<ObsidianVaultNode[]>([]);
  const [notePaths, setNotePaths] = useState<string[]>([]);
  const [notesByPath, setNotesByPath] = useState<Record<string, ObsidianNoteRecord>>({});
  const [activeNotePath, setActiveNotePath] = useState<string | null>(initialNotePath);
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

  const rootHandleRef = useRef<FSDirectoryHandle | null>(null);
  const fileHandlesRef = useRef<Record<string, FSFileHandle>>({});
  const extraFoldersRef = useRef<string[]>([]);
  const notesRef = useRef<Record<string, ObsidianNoteRecord>>({});
  const autoSaveTimersRef = useRef<Record<string, number>>({});
  const modeRef = useRef<ObsidianConnectionMode>('disconnected');

  useEffect(() => {
    notesRef.current = notesByPath;
  }, [notesByPath]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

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

  // Load note content lazily in live-fs mode
  const loadNoteFromHandle = useCallback(
    async (path: string, forceReload = false): Promise<ObsidianNoteRecord | null> => {
      const existing = notesRef.current[path];
      if (!forceReload && existing && existing.dirty) {
        return existing;
      }

      if (modeRef.current !== 'live-fs') {
        return existing || null;
      }

      const handle = fileHandlesRef.current[path];
      if (!handle) return existing || null;

      setIsLoadingNote(true);
      try {
        const { content, lastModified } = await readMarkdownFromHandle(handle);
        const record = buildNoteRecordFromMarkdown(path, content, lastModified, {
          dirty: false,
          lastSavedAt: new Date(lastModified).toISOString(),
        });
        setNotesByPath((prev) => ({ ...prev, [path]: record }));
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
    []
  );

  // Hydrate all notes in background (capped reasonably) so #tags and [[backlinks]] work across the vault
  const hydrateVaultIndexInBackground = useCallback(
    async (paths: string[], handles: Record<string, FSFileHandle>) => {
      const limit = Math.min(paths.length, 250);
      const batchSize = 20;
      for (let i = 0; i < limit; i += batchSize) {
        const slice = paths.slice(i, i + batchSize);
        const results = await Promise.all(
          slice.map(async (p) => {
            if (notesRef.current[p]?.dirty) return null;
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
        results.forEach((rec) => {
          if (rec && !notesRef.current[rec.path]?.dirty) {
            updates[rec.path] = rec;
          }
        });
        if (Object.keys(updates).length > 0) {
          setNotesByPath((prev) => ({ ...prev, ...updates }));
        }
      }
    },
    []
  );

  const openAndScanRootHandle = useCallback(
    async (handle: FSDirectoryHandle, preferredNotePath?: string | null) => {
      setIsScanning(true);
      setError(null);
      try {
        const scanned = await scanVaultDirectoryHandle(handle);
        rootHandleRef.current = handle;
        fileHandlesRef.current = scanned.fileHandles;
        setVaultName(handle.name);
        setTree(scanned.tree);
        setNotePaths(scanned.notePaths);
        setMode('live-fs');
        modeRef.current = 'live-fs';

        // Keep dirty local edits if re-scanning, drop deleted files
        setNotesByPath((prev) => {
          const next: Record<string, ObsidianNoteRecord> = {};
          const validSet = new Set(scanned.notePaths);
          Object.entries(prev).forEach(([p, rec]) => {
            if (validSet.has(p)) {
              next[p] = rec;
            }
          });
          return next;
        });

        // Pick active note: preferred -> existing -> first available
        const candidatePath =
          (preferredNotePath && scanned.fileHandles[preferredNotePath]
            ? preferredNotePath
            : null) ||
          (activeNotePath && scanned.fileHandles[activeNotePath]
            ? activeNotePath
            : null) ||
          scanned.notePaths[0] ||
          null;

        setActiveNotePath(candidatePath);
        if (candidatePath) {
          await loadNoteFromHandle(candidatePath, false);
        }

        // Background index for #tags & backlinks
        void hydrateVaultIndexInBackground(scanned.notePaths, scanned.fileHandles);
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
    [activeNotePath, hydrateVaultIndexInBackground, loadNoteFromHandle]
  );

  // Check IndexedDB on mount for a previously connected vault handle
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!capabilities.hasDirectoryPicker) return;
      const savedHandle = await loadVaultHandleFromIDB();
      if (!savedHandle || cancelled) return;
      rootHandleRef.current = savedHandle;
      setVaultName(savedHandle.name);

      if (capabilities.canUseLiveFS) {
        const perm = await queryVaultPermission(savedHandle);
        if (cancelled) return;
        if (perm === 'granted') {
          await openAndScanRootHandle(savedHandle, initialNotePath);
        } else {
          setMode('needs-permission');
        }
      } else {
        setMode('needs-permission');
      }
    })();
    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectLiveVault = useCallback(async (): Promise<boolean> => {
    setError(null);
    try {
      const handle = await pickLocalObsidianVault();
      await saveVaultHandleToIDB(handle);
      const ok = await openAndScanRootHandle(handle, null);
      if (ok) {
        onNotify?.(`Connected Obsidian vault "${handle.name}"`);
        onLogActivity?.(handle.name, 'Connected local Obsidian vault');
      }
      return ok;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      if (err instanceof DOMException && err.name === 'SecurityError') {
        setError(
          'Direct folder access is restricted inside an embedded preview frame. Open Folio in a full browser tab for live disk writes, or use "Open Folder (Import Mode)" below right now.'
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
  }, [onLogActivity, onNotify, openAndScanRootHandle]);

  const reconnectSavedVault = useCallback(async (): Promise<boolean> => {
    setError(null);
    const saved = rootHandleRef.current || (await loadVaultHandleFromIDB());
    if (!saved) {
      return connectLiveVault();
    }
    try {
      const granted = await requestVaultPermission(saved);
      if (!granted) {
        setError(
          'Folder write permission was not granted. Click Reconnect to try again or select another vault folder.'
        );
        return false;
      }
      const ok = await openAndScanRootHandle(saved, activeNotePath);
      if (ok) {
        onNotify?.(`Reconnected "${saved.name}"`);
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
  }, [activeNotePath, connectLiveVault, onNotify, openAndScanRootHandle]);

  const importFallbackFolder = useCallback(
    async (files: FileList) => {
      setIsScanning(true);
      setError(null);
      try {
        const imported = await importObsidianVaultFromFileList(files);
        rootHandleRef.current = null;
        fileHandlesRef.current = {};
        extraFoldersRef.current = [];
        setVaultName(imported.vaultName);
        setTree(imported.tree);
        setNotePaths(imported.notePaths);
        setNotesByPath(imported.notesByPath);
        setMode('fallback-import');
        modeRef.current = 'fallback-import';

        const firstNote =
          (activeNotePath && imported.notesByPath[activeNotePath]
            ? activeNotePath
            : imported.notePaths[0]) || null;
        setActiveNotePath(firstNote);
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
    [activeNotePath, onLogActivity, onNotify]
  );

  const disconnectVault = useCallback(async () => {
    Object.values(autoSaveTimersRef.current).forEach((timerId) =>
      window.clearTimeout(timerId)
    );
    autoSaveTimersRef.current = {};
    rootHandleRef.current = null;
    fileHandlesRef.current = {};
    extraFoldersRef.current = [];
    await clearVaultHandleFromIDB();
    setMode('disconnected');
    setVaultName(null);
    setTree([]);
    setNotePaths([]);
    setNotesByPath({});
    setActiveNotePath(null);
    setError(null);
    onNotify?.('Disconnected Obsidian vault');
  }, [onNotify]);

  const refreshVaultFromDisk = useCallback(async () => {
    if (modeRef.current !== 'live-fs' || !rootHandleRef.current) return;
    const ok = await openAndScanRootHandle(rootHandleRef.current, activeNotePath);
    if (ok) {
      onNotify?.('Refreshed vault from local disk');
    }
  }, [activeNotePath, onNotify, openAndScanRootHandle]);

  const selectNote = useCallback(
    async (path: string) => {
      setActiveNotePath(path);
      if (modeRef.current === 'live-fs') {
        await loadNoteFromHandle(path, false);
      }
    },
    [loadNoteFromHandle]
  );

  const saveNoteNow = useCallback(
    async (path: string) => {
      const note = notesRef.current[path];
      if (!note) return;

      if (autoSaveTimersRef.current[path]) {
        window.clearTimeout(autoSaveTimersRef.current[path]);
        delete autoSaveTimersRef.current[path];
      }

      if (modeRef.current === 'fallback-import') {
        downloadMarkdownFile(note.title, note.rawMarkdown);
        const nowIso = new Date().toISOString();
        setNotesByPath((prev) =>
          prev[path]
            ? { ...prev, [path]: { ...prev[path], dirty: false, lastSavedAt: nowIso } }
            : prev
        );
        onNotify?.(`Downloaded "${note.title}.md"`);
        return;
      }

      const handle = fileHandlesRef.current[path];
      if (!handle) {
        setError(`File handle not found for "${path}". Try refreshing the vault.`);
        return;
      }

      setNotesByPath((prev) =>
        prev[path] ? { ...prev, [path]: { ...prev[path], isSaving: true } } : prev
      );

      try {
        const snapshotRaw = note.rawMarkdown;
        const updatedMtime = await writeMarkdownToHandle(handle, snapshotRaw);
        const nowIso = new Date().toISOString();
        setNotesByPath((prev) => {
          const curr = prev[path];
          if (!curr) return prev;
          const stillMatches = curr.rawMarkdown === snapshotRaw;
          return {
            ...prev,
            [path]: {
              ...curr,
              isSaving: false,
              dirty: stillMatches ? false : curr.dirty,
              lastSavedAt: nowIso,
              lastModified: updatedMtime,
            },
          };
        });
      } catch (err) {
        setNotesByPath((prev) =>
          prev[path] ? { ...prev, [path]: { ...prev[path], isSaving: false } } : prev
        );
        setError(
          err instanceof Error
            ? `Failed to save "${path}": ${err.message}`
            : `Failed to save "${path}".`
        );
      }
    },
    [onNotify]
  );

  const scheduleAutoSave = useCallback(
    (path: string) => {
      if (!autoSave || modeRef.current !== 'live-fs') return;
      if (autoSaveTimersRef.current[path]) {
        window.clearTimeout(autoSaveTimersRef.current[path]);
      }
      autoSaveTimersRef.current[path] = window.setTimeout(() => {
        delete autoSaveTimersRef.current[path];
        void saveNoteNow(path);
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
      setNotesByPath((prev) => {
        const curr = prev[path];
        if (!curr) return prev;
        const nextRaw = blocksToMarkdown(nextBlocks, curr.frontmatter);
        const rebuilt = buildNoteRecordFromMarkdown(path, nextRaw, curr.lastModified, {
          dirty: true,
          lastSavedAt: curr.lastSavedAt,
        });
        return {
          ...prev,
          [path]: {
            ...rebuilt,
            // Preserve live block IDs so cursor/focus in BlockEditor never jumps
            blocks: nextBlocks,
          },
        };
      });
      scheduleAutoSave(path);
    },
    [scheduleAutoSave]
  );

  const updateNoteRawMarkdown = useCallback(
    (path: string, nextRaw: string) => {
      setNotesByPath((prev) => {
        const curr = prev[path];
        if (!curr) return prev;
        const rebuilt = buildNoteRecordFromMarkdown(path, nextRaw, curr.lastModified, {
          dirty: true,
          lastSavedAt: curr.lastSavedAt,
        });
        return {
          ...prev,
          [path]: rebuilt,
        };
      });
      scheduleAutoSave(path);
    },
    [scheduleAutoSave]
  );

  const reloadNoteFromDisk = useCallback(
    async (path: string) => {
      if (modeRef.current !== 'live-fs') return;
      const reloaded = await loadNoteFromHandle(path, true);
      if (reloaded) {
        onNotify?.(`Reloaded "${reloaded.title}" from disk`);
      }
    },
    [loadNoteFromHandle, onNotify]
  );

  const createNote = useCallback(
    async (folderPath: string, name: string): Promise<string | null> => {
      const cleanBase = sanitizeFileName(name);
      if (!cleanBase) return null;
      const cleanFolder = folderPath.replace(/^\/+|\/+$/g, '');
      const targetPath = cleanFolder
        ? `${cleanFolder}/${cleanBase}.md`
        : `${cleanBase}.md`;

      if (notesRef.current[targetPath] || fileHandlesRef.current[targetPath]) {
        setActiveNotePath(targetPath);
        if (modeRef.current === 'live-fs') {
          await loadNoteFromHandle(targetPath, false);
        }
        return targetPath;
      }

      // Blank note by default (no dummy content)
      const initialContent = '';
      const now = Date.now();

      if (modeRef.current === 'live-fs' && rootHandleRef.current) {
        try {
          const created = await createNoteOnDisk(
            rootHandleRef.current,
            cleanFolder,
            cleanBase,
            initialContent
          );
          fileHandlesRef.current[created.path] = created.fileHandle;
          const record = buildNoteRecordFromMarkdown(
            created.path,
            initialContent,
            created.lastModified,
            { dirty: false, lastSavedAt: new Date(created.lastModified).toISOString() }
          );
          setNotesByPath((prev) => ({ ...prev, [created.path]: record }));
          const scanned = await scanVaultDirectoryHandle(rootHandleRef.current);
          fileHandlesRef.current = scanned.fileHandles;
          setTree(scanned.tree);
          setNotePaths(scanned.notePaths);
          setActiveNotePath(created.path);
          onNotify?.(`Created "${created.path}"`);
          onLogActivity?.(vaultName || 'Obsidian', `Created note "${created.path}"`);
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
      const nextNotes = { ...notesRef.current, [targetPath]: record };
      const nextPaths = Array.from(new Set([...notePaths, targetPath])).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' })
      );
      setNotesByPath(nextNotes);
      setNotePaths(nextPaths);
      setTree(buildVaultTreeFromPaths(nextPaths, extraFoldersRef.current));
      setActiveNotePath(targetPath);
      onNotify?.(`Created "${targetPath}"`);
      return targetPath;
    },
    [loadNoteFromHandle, notePaths, onLogActivity, onNotify, vaultName]
  );

  const createFolder = useCallback(
    async (parentFolderPath: string, name: string) => {
      const cleanName = sanitizeFileName(name);
      if (!cleanName) return;
      const cleanParent = parentFolderPath.replace(/^\/+|\/+$/g, '');
      const relPath = cleanParent ? `${cleanParent}/${cleanName}` : cleanName;

      if (modeRef.current === 'live-fs' && rootHandleRef.current) {
        try {
          await createFolderOnDisk(rootHandleRef.current, cleanParent, cleanName);
          const scanned = await scanVaultDirectoryHandle(rootHandleRef.current);
          fileHandlesRef.current = scanned.fileHandles;
          setTree(scanned.tree);
          setNotePaths(scanned.notePaths);
          onNotify?.(`Created folder "${relPath}"`);
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to create folder on disk.'
          );
        }
        return;
      }

      extraFoldersRef.current = Array.from(
        new Set([...extraFoldersRef.current, relPath])
      );
      setTree(buildVaultTreeFromPaths(notePaths, extraFoldersRef.current));
      onNotify?.(`Created folder "${relPath}"`);
    },
    [notePaths, onNotify]
  );

  const renameNote = useCallback(
    async (oldPath: string, newBaseName: string): Promise<string | null> => {
      const cleanBase = sanitizeFileName(newBaseName);
      if (!cleanBase) return null;
      const existing = notesRef.current[oldPath];
      const currentContent = existing?.rawMarkdown ?? '';
      const parent = getParentFolderPath(oldPath);
      const nextPath = parent ? `${parent}/${cleanBase}.md` : `${cleanBase}.md`;
      if (nextPath === oldPath) return oldPath;

      if (modeRef.current === 'live-fs' && rootHandleRef.current) {
        try {
          const renamed = await renameNoteOnDisk(
            rootHandleRef.current,
            oldPath,
            cleanBase,
            currentContent
          );
          delete fileHandlesRef.current[oldPath];
          fileHandlesRef.current[renamed.newPath] = renamed.fileHandle;

          const updatedRecord = buildNoteRecordFromMarkdown(
            renamed.newPath,
            currentContent,
            renamed.lastModified,
            { dirty: false, lastSavedAt: new Date(renamed.lastModified).toISOString() }
          );
          setNotesByPath((prev) => {
            const copy = { ...prev };
            delete copy[oldPath];
            copy[renamed.newPath] = updatedRecord;
            return copy;
          });

          const scanned = await scanVaultDirectoryHandle(rootHandleRef.current);
          fileHandlesRef.current = scanned.fileHandles;
          setTree(scanned.tree);
          setNotePaths(scanned.notePaths);
          if (activeNotePath === oldPath) {
            setActiveNotePath(renamed.newPath);
          }
          onNotify?.(`Renamed to "${cleanBase}.md"`);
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
      const nextPaths = notePaths
        .map((p) => (p === oldPath ? nextPath : p))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
      setNotesByPath((prev) => {
        const copy = { ...prev };
        delete copy[oldPath];
        copy[nextPath] = updatedRecord;
        return copy;
      });
      setNotePaths(nextPaths);
      setTree(buildVaultTreeFromPaths(nextPaths, extraFoldersRef.current));
      if (activeNotePath === oldPath) {
        setActiveNotePath(nextPath);
      }
      onNotify?.(`Renamed to "${cleanBase}.md"`);
      return nextPath;
    },
    [activeNotePath, notePaths, onNotify]
  );

  const deleteNote = useCallback(
    async (path: string) => {
      if (autoSaveTimersRef.current[path]) {
        window.clearTimeout(autoSaveTimersRef.current[path]);
        delete autoSaveTimersRef.current[path];
      }

      if (modeRef.current === 'live-fs' && rootHandleRef.current) {
        try {
          await deleteNoteOnDisk(rootHandleRef.current, path);
          delete fileHandlesRef.current[path];
          const scanned = await scanVaultDirectoryHandle(rootHandleRef.current);
          fileHandlesRef.current = scanned.fileHandles;
          setTree(scanned.tree);
          setNotePaths(scanned.notePaths);
          setNotesByPath((prev) => {
            const copy = { ...prev };
            delete copy[path];
            return copy;
          });
          if (activeNotePath === path) {
            setActiveNotePath(scanned.notePaths[0] || null);
          }
          onNotify?.(`Deleted "${getNoteBaseName(path)}.md"`);
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Failed to delete note from disk.'
          );
        }
        return;
      }

      const nextPaths = notePaths.filter((p) => p !== path);
      setNotesByPath((prev) => {
        const copy = { ...prev };
        delete copy[path];
        return copy;
      });
      setNotePaths(nextPaths);
      setTree(buildVaultTreeFromPaths(nextPaths, extraFoldersRef.current));
      if (activeNotePath === path) {
        setActiveNotePath(nextPaths[0] || null);
      }
      onNotify?.(`Removed "${getNoteBaseName(path)}.md"`);
    },
    [activeNotePath, notePaths, onNotify]
  );

  const downloadNote = useCallback(
    (path: string) => {
      const note = notesRef.current[path];
      if (!note) return;
      downloadMarkdownFile(note.title, note.rawMarkdown);
      onNotify?.(`Exported "${note.title}.md"`);
    },
    [onNotify]
  );

  const resolveWikilink = useCallback(
    (target: string): string | null => resolveWikilinkPath(target, notePaths),
    [notePaths]
  );

  const openOrCreateWikilink = useCallback(
    async (target: string) => {
      const existingPath = resolveWikilinkPath(target, notePaths);
      if (existingPath) {
        await selectNote(existingPath);
        return;
      }
      const slashIdx = target.lastIndexOf('/');
      const folder = slashIdx === -1 ? '' : target.slice(0, slashIdx);
      const name = slashIdx === -1 ? target : target.slice(slashIdx + 1);
      await createNote(folder, name);
    },
    [createNote, notePaths, selectNote]
  );

  const allTags = useMemo(() => {
    const seen = new Map<string, string>();
    Object.values(notesByPath).forEach((note) => {
      note.tags.forEach((t) => {
        const key = t.toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, t);
        }
      });
    });
    return Array.from(seen.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' })
    );
  }, [notesByPath]);

  const backlinkIndex = useMemo(
    () => buildBacklinkIndex(notesByPath, notePaths),
    [notesByPath, notePaths]
  );

  const backlinksForActive = useMemo(
    () => (activeNotePath ? backlinkIndex[activeNotePath] || [] : []),
    [activeNotePath, backlinkIndex]
  );

  const activeNote = activeNotePath ? notesByPath[activeNotePath] || null : null;

  const dirtyNotesCount = useMemo(
    () => Object.values(notesByPath).filter((n) => n.dirty).length,
    [notesByPath]
  );

  const quickSearchNotes = useMemo<ObsidianQuickSearchNote[]>(() => {
    return notePaths.map((p) => ({
      path: p,
      title: getNoteBaseName(p),
      folder: getParentFolderPath(p) || vaultName || 'Obsidian Vault',
      tags: notesByPath[p]?.tags || [],
    }));
  }, [notePaths, notesByPath, vaultName]);

  return {
    mode,
    vaultName,
    tree,
    notePaths,
    notesByPath,
    activeNotePath,
    activeNote,
    isScanning,
    isLoadingNote,
    error,
    clearError,
    autoSave,
    toggleAutoSave,
    capabilities,
    allTags,
    backlinksForActive,
    dirtyNotesCount,
    quickSearchNotes,
    connectLiveVault,
    reconnectSavedVault,
    importFallbackFolder,
    disconnectVault,
    refreshVaultFromDisk,
    selectNote,
    updateNoteBlocks,
    updateNoteRawMarkdown,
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
