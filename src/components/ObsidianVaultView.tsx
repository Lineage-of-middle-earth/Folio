import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Link2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import { ObsidianVaultNode } from '../types/workspace';
import { ObsidianVaultController } from '../hooks/useObsidianVault';
import {
  countWords,
  getNoteBaseName,
  getParentFolderPath,
  parseFrontmatterProperties,
  splitFrontmatter,
} from '../lib/obsidianMarkdown';
import { getTaskTagColorTheme, loadCustomTagColors } from '../lib/tagColors';
import { BlockEditor } from './BlockEditor';
import './ObsidianVaultView.css';

interface ObsidianVaultViewProps {
  vault: ObsidianVaultController;
  fullWidth?: boolean;
}

function formatShortTimestamp(ms: number): string {
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

const vaultEase = [0.22, 1, 0.36, 1] as const;

function VaultFolderContents({ children }: { children: React.ReactNode }) {
  const isPresent = useIsPresent();
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      inert={!isPresent}
      aria-hidden={!isPresent || undefined}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.2, ease: vaultEase }}
      className="overflow-hidden"
    >
      <div className="space-y-0.5 px-0.5 py-0.5">{children}</div>
    </motion.div>
  );
}

export const ObsidianVaultView: React.FC<ObsidianVaultViewProps> = ({
  vault,
  fullWidth = false,
}) => {
  const [editorMode, setEditorMode] = useState<'blocks' | 'markdown'>('blocks');
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [showVaultMenu, setShowVaultMenu] = useState(false);
  const [showFrontmatter, setShowFrontmatter] = useState(false);

  // Inline note/folder creation state
  const [creatingKind, setCreatingKind] = useState<'note' | 'folder' | null>(null);
  const [creatingTargetFolder, setCreatingTargetFolder] = useState<string>('');
  const [creatingName, setCreatingName] = useState('');

  // Inline note rename state
  const [isRenamingNote, setIsRenamingNote] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const switcherId = useId();
  const customTagColors = useMemo(() => loadCustomTagColors(), []);

  // Reset rename/delete prompt when switching notes
  useEffect(() => {
    setIsRenamingNote(false);
    setConfirmDeletePath(null);
  }, [vault.activeNotePath]);

  // Focus inline creator input when opened
  useEffect(() => {
    if (creatingKind) {
      window.setTimeout(() => createInputRef.current?.focus(), 20);
    }
  }, [creatingKind]);

  // Expand parent folders of the currently active note automatically
  useEffect(() => {
    if (!vault.activeNotePath) return;
    const parent = getParentFolderPath(vault.activeNotePath);
    if (!parent) return;
    const segments = parent.split('/');
    setExpandedFolders((prev) => {
      let changed = false;
      const next = { ...prev };
      let acc = '';
      for (const seg of segments) {
        acc = acc ? `${acc}/${seg}` : seg;
        if (next[acc] !== true) {
          next[acc] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [vault.activeNotePath]);

  // Cmd+S / Ctrl+S to save active note immediately
  useEffect(() => {
    if (!vault.activeNotePath) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (vault.activeNotePath) {
          void vault.saveNoteNow(vault.activeNotePath);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [vault]);

  const query = useDeferredValue(searchQuery.trim().toLowerCase());
  const hasFilters = Boolean(searchQuery.trim() || tagFilter);
  const searchResults = useMemo(() => {
    if (!query && !tagFilter) return [];
    const matches = vault.notePaths.flatMap((path) => {
      const note = vault.notesByPath[path];
      if (tagFilter && !note?.tags.some((tag) => tag.toLowerCase() === tagFilter.toLowerCase())) return [];
      const lowerPath = path.toLowerCase();
      const name = getNoteBaseName(path.split('/').at(-1) ?? path);
      const lowerName = name.toLowerCase();
      if (!query || lowerName === query) return [{ path, name, rank: 0 }];
      if (lowerName.startsWith(query)) return [{ path, name, rank: 1 }];
      if (lowerName.includes(query)) return [{ path, name, rank: 2 }];
      if (lowerPath.includes(query)) return [{ path, name, rank: 3 }];
      if (note?.rawMarkdown.toLowerCase().includes(query)) return [{ path, name, rank: 4 }];
      return [];
    });
    return matches.sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path));
  }, [query, tagFilter, vault.notePaths, vault.notesByPath]);

  const openNote = (path: string) => {
    setMobileFilesOpen(false);
    void vault.selectNote(path);
  };

  const clearFilters = () => {
    setSearchQuery('');
    setTagFilter('');
    searchInputRef.current?.focus();
  };

  const handleFallbackFolderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void vault.importFallbackFolder(e.target.files);
    }
    e.target.value = '';
  };

  const triggerFallbackPicker = () => {
    fallbackInputRef.current?.click();
  };

  const startCreate = (kind: 'note' | 'folder', targetFolder = '') => {
    setCreatingKind(kind);
    setCreatingTargetFolder(targetFolder);
    setCreatingName('');
    if (targetFolder) {
      setExpandedFolders((prev) => ({ ...prev, [targetFolder]: true }));
    }
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = creatingName.trim();
    if (!clean || !creatingKind) return;
    if (creatingKind === 'note') {
      const path = await vault.createNote(creatingTargetFolder, clean);
      if (!path) return;
      setMobileFilesOpen(false);
    } else {
      await vault.createFolder(creatingTargetFolder, clean);
    }
    setCreatingKind(null);
    setCreatingName('');
  };

  const handleCommitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vault.activeNotePath || !renameDraft.trim()) {
      setIsRenamingNote(false);
      return;
    }
    await vault.renameNote(vault.activeNotePath, renameDraft.trim());
    setIsRenamingNote(false);
  };

  const activeNote = vault.activeNote;
  const activeFrontmatterProps = useMemo(
    () => (activeNote ? parseFrontmatterProperties(activeNote.frontmatter) : []),
    [activeNote]
  );
  const activeWordCount = useMemo(() => {
    if (!activeNote) return 0;
    const { body } = splitFrontmatter(activeNote.rawMarkdown);
    return countWords(body);
  }, [activeNote]);

  const breadcrumbSegments = useMemo(() => {
    if (!vault.activeNotePath) return [];
    const parent = getParentFolderPath(vault.activeNotePath);
    return parent ? parent.split('/') : [];
  }, [vault.activeNotePath]);

  const renderNoteRow = (path: string, name: string, depth?: number) => {
    const selected = vault.activeNotePath === path;
    const folder = depth === undefined ? getParentFolderPath(path) || 'Vault root' : null;

    return (
      <button
        key={path}
        type="button"
        aria-current={selected ? 'page' : undefined}
        onClick={() => openNote(path)}
        title={path}
        style={{ paddingInlineStart: depth === undefined ? 8 : 26 + Math.min(depth, 6) * 12 }}
        className="folio-vault-action flex min-h-8 w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-sm text-neutral-700 hover:bg-neutral-200/60 aria-[current=page]:bg-[var(--folio-tint)] aria-[current=page]:text-[var(--folio-ink)] dark:text-neutral-300 dark:hover:bg-neutral-800"
      >
        <FileText aria-hidden="true" className="size-3.5 shrink-0 opacity-65" />
        <span className="min-w-0 flex-1">
          <span className={`block truncate ${selected ? 'font-semibold' : ''}`}>{name}</span>
          {folder && <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">{folder}</span>}
        </span>
        {vault.notesByPath[path]?.dirty && (
          <span title="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400">
            <span className="sr-only">Unsaved changes</span>
          </span>
        )}
      </button>
    );
  };

  const renderTreeNode = (node: ObsidianVaultNode, depth = 0) => {
    if (node.kind === 'file') return renderNoteRow(node.path, getNoteBaseName(node.name), depth);

    const isExpanded = Boolean(expandedFolders[node.path]);
    return (
      <div key={node.path}>
        <div
          style={{ paddingInlineStart: Math.min(depth, 6) * 12 }}
          className="folio-vault-folder group flex items-center gap-0.5 rounded-lg pr-1 hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
        >
          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={() => setExpandedFolders((prev) => ({ ...prev, [node.path]: !isExpanded }))}
            title={node.path}
            className="folio-vault-action flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm font-medium text-neutral-800 dark:text-neutral-200"
          >
            <ChevronRight aria-hidden="true" className={`size-3.5 shrink-0 text-neutral-500 transition-transform motion-reduce:transition-none ${isExpanded ? 'rotate-90' : ''}`} />
            {isExpanded
              ? <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-[var(--folio-muted)]" />
              : <Folder aria-hidden="true" className="size-4 shrink-0 text-[var(--folio-muted)]" />}
            <span className="truncate">{node.name}</span>
          </button>
          <button
            type="button"
            onClick={() => startCreate('note', node.path)}
            className="folio-vault-action grid size-7 shrink-0 place-items-center rounded-md text-neutral-600 hover:bg-neutral-300/60 focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 dark:text-neutral-300 dark:hover:bg-neutral-700"
            title={`New note inside ${node.name}`}
            aria-label={`New note inside ${node.name}`}
          >
            <Plus aria-hidden="true" className="size-3.5" />
          </button>
        </div>
        <AnimatePresence initial={false}>
          {isExpanded && (
            <VaultFolderContents key={node.path}>
              {node.children?.length
                ? node.children.map((child) => renderTreeNode(child, depth + 1))
                : <p style={{ paddingInlineStart: 35 + Math.min(depth, 6) * 12 }} className="py-1 text-xs text-neutral-500 dark:text-neutral-400">Empty folder</p>}
            </VaultFolderContents>
          )}
        </AnimatePresence>
      </div>
    );
  };

  // Hidden directory upload input for iframe / non-Chromium fallback
  const hiddenFallbackInput = (
    <input
      ref={fallbackInputRef}
      type="file"
      webkitdirectory
      multiple
      onChange={handleFallbackFolderChange}
      className="hidden"
    />
  );

  // ============================================================================
  // DISCONNECTED OR RECONNECT-PERMISSION ZERO STATE
  // ============================================================================
  if (vault.mode === 'disconnected' || vault.mode === 'needs-permission') {
    const isReconnect = vault.mode === 'needs-permission' && Boolean(vault.vaultName);

    return (
      <div className="vault-welcome">
        {hiddenFallbackInput}
        <section className="vault-welcome-card">
          <div className="vault-welcome-art" aria-hidden="true" />
          <div className="vault-welcome-body">
            <div className="vault-book-icon" aria-hidden="true"><BookOpen size={24} strokeWidth={1.6} /></div>
            <h1 className="folio-editorial-title">
              {isReconnect ? `Reconnect “${vault.vaultName}”` : 'Your Obsidian vault'}
            </h1>
            <p className="vault-intro">
              {isReconnect
                ? 'Allow folder access to continue working with your local notes.'
                : vault.capabilities.canUseLiveFS
                  ? 'Choose your vault folder to read and edit Markdown notes on your device.'
                  : 'Import your vault folder to read, edit, and export your Markdown notes.'}
            </p>

          {vault.error && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50/80 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="leading-relaxed">{vault.error}</span>
              </div>
              <button
                type="button"
                onClick={vault.clearError}
                className="shrink-0 font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Primary Connection Actions */}
          <div className="vault-actions flex flex-wrap items-center gap-2.5">
            {isReconnect ? (
              <>
                <button
                  type="button"
                  onClick={() => void vault.reconnectSavedVault()}
                  disabled={vault.isScanning}
                  className="inline-flex items-center gap-2 rounded-lg folio-primary px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                >
                  {vault.isScanning ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookOpen className="h-3.5 w-3.5" />
                  )}
                  <span>Reconnect &ldquo;{vault.vaultName}&rdquo;</span>
                </button>
                <button
                  type="button"
                  onClick={() => void vault.connectLiveVault()}
                  disabled={vault.isScanning}
                  className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>Choose another vault</span>
                </button>
                <button
                  type="button"
                  onClick={() => void vault.disconnectVault()}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-200 whitespace-nowrap shrink-0"
                >
                  <span>Forget</span>
                </button>
              </>
            ) : (
              <>
                {vault.capabilities.canUseLiveFS ? (
                  <button
                    type="button"
                    onClick={() => void vault.connectLiveVault()}
                    disabled={vault.isScanning}
                    className="inline-flex items-center gap-2 rounded-lg folio-primary px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {vault.isScanning ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" />
                    )}
                    <span>Connect vault</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={triggerFallbackPicker}
                    disabled={vault.isScanning}
                    className="inline-flex items-center gap-2 rounded-lg folio-primary px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {vault.isScanning ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" />
                    )}
                    <span>Import vault</span>
                  </button>
                )}

                {vault.capabilities.canUseLiveFS ? (
                  <button
                    type="button"
                    onClick={triggerFallbackPicker}
                    disabled={vault.isScanning}
                    className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                  >
                    <HardDrive className="h-3.5 w-3.5" />
                    <span>Import a copy</span>
                  </button>
                ) : (
                  vault.capabilities.hasDirectoryPicker && (
                    <button
                      type="button"
                      onClick={() => void vault.connectLiveVault()}
                      disabled={vault.isScanning}
                      className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3.5 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0"
                    >
                      <HardDrive className="h-3.5 w-3.5" />
                      <span>Try Live Disk Access</span>
                    </button>
                  )
                )}
              </>
            )}
          </div>

          {/* Embedded Preview / Browser Compatibility Note */}
          {!vault.capabilities.canUseLiveFS && (
            <div className="rounded-xl border border-neutral-200 bg-[#F8F8F7] px-4 py-3 text-xs leading-relaxed text-neutral-600 dark:border-neutral-800 dark:bg-[#20201E] dark:text-neutral-400">
              {vault.capabilities.inIframe ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>
                    Edits to imported notes are saved by export. Open a separate tab to connect directly to disk.
                  </span>
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
                  >
                    <span>Open in New Tab</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                </div>
              ) : (
                <span>
                  Export your edits as Markdown files. For direct saving, connect your vault in Chrome or Edge.
                </span>
              )}
            </div>
          )}

          </div>
        </section>
      </div>
    );
  }

  // ============================================================================
  // CONNECTED TWO-PANE OBSIDIAN VAULT WORKSPACE
  // ============================================================================
  const isLive = vault.mode === 'live-fs';

  const showMobileFiles = mobileFilesOpen || !vault.activeNotePath;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {hiddenFallbackInput}
      {vault.error && (
        <div role="alert" className="flex items-start justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <span>{vault.error}</span>
          <button type="button" onClick={vault.clearError} className="shrink-0 font-medium underline">Dismiss</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside aria-label="Vault files" data-mobile-active={showMobileFiles} className={`folio-vault-files ${showMobileFiles ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col border-[var(--folio-line)] bg-[var(--folio-paper)] md:flex md:w-64 md:flex-none md:border-r xl:w-72`}>
        {activeNote && (
          <button type="button" onClick={() => setMobileFilesOpen(false)} className="folio-vault-action flex items-center gap-2 border-b border-[var(--folio-line)] px-4 py-3 text-left text-sm font-medium text-[var(--folio-ink)] md:hidden">
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">Back to {activeNote.title}</span>
          </button>
        )}
        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--folio-tint)] text-[var(--folio-ink)]">
              <BookOpen aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 title={vault.vaultName ?? undefined} className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">{vault.vaultName || 'Obsidian vault'}</h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{isLive ? 'Connected to disk' : 'Imported copy'}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() =>
                startCreate(
                  'note',
                  vault.activeNotePath ? getParentFolderPath(vault.activeNotePath) : ''
                )
              }
              className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              title="New note"
              aria-label="New note"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                startCreate(
                  'folder',
                  vault.activeNotePath ? getParentFolderPath(vault.activeNotePath) : ''
                )
              }
              className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              title="New folder"
              aria-label="New folder"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
            {isLive && (
              <button
                type="button"
                onClick={() => void vault.refreshVaultFromDisk()}
                disabled={vault.isScanning}
                className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 disabled:opacity-50 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                title="Refresh vault from disk"
                aria-label="Refresh vault from disk"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${vault.isScanning ? 'animate-spin' : ''}`}
                />
              </button>
            )}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowVaultMenu((v) => !v)}
                className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                title="Vault options"
                aria-label="Vault options"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
              <AnimatePresence>
                {showVaultMenu && (
                  <motion.div
                    initial={{ opacity: 0, y: 4, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.96 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 top-full z-30 mt-1 w-52 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                  >
                    {isLive && (
                      <button
                        type="button"
                        onClick={() => {
                          vault.toggleAutoSave();
                          setShowVaultMenu(false);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                      >
                        <span>Auto-save to disk</span>
                        <span
                          className={`font-medium ${
                            vault.autoSave
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-neutral-400'
                          }`}
                        >
                          {vault.autoSave ? 'On' : 'Off'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowVaultMenu(false);
                        if (vault.capabilities.canUseLiveFS) {
                          void vault.connectLiveVault();
                        } else {
                          triggerFallbackPicker();
                        }
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-neutral-500" />
                      <span>Switch Vault Folder</span>
                    </button>
                    <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowVaultMenu(false);
                        void vault.disconnectVault();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <Unplug className="h-3.5 w-3.5" />
                      <span>Disconnect Vault</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        <div className="space-y-2 border-b border-[var(--folio-line)] px-3 pb-3">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-500" />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Search vault notes"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Escape' && searchQuery) {
                  e.preventDefault();
                  setSearchQuery('');
                }
                if (e.key === 'Enter' && query === searchQuery.trim().toLowerCase() && searchResults[0]) {
                  e.preventDefault();
                  openNote(searchResults[0].path);
                }
              }}
              placeholder="Find a note…"
              className="w-full rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] py-2 pl-8 pr-2 text-sm text-neutral-900 placeholder:text-neutral-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
            />
          </div>
          {vault.allTags.length > 0 && (
            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              aria-label="Filter vault notes by tag"
              className="w-full rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
            >
              <option value="">All tags</option>
              {vault.allTags.map((tag) => <option key={tag} value={tag}>#{tag}</option>)}
            </select>
          )}
        </div>

        {/* Inline New Note / New Folder Creator */}
        <AnimatePresence initial={false}>
          {creatingKind && (
            <motion.form
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
              onSubmit={submitCreate}
              className="border-b border-neutral-200/80 bg-white px-2.5 py-2 dark:border-neutral-800 dark:bg-[#191918]"
            >
              <div className="mb-1 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                <span className="truncate">
                  New {creatingKind}
                  {creatingTargetFolder ? ` in ${creatingTargetFolder}` : ' in root'}
                </span>
                <button
                  type="button"
                  onClick={() => setCreatingKind(null)}
                  className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                  aria-label="Cancel creation"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  ref={createInputRef}
                  type="text"
                  value={creatingName}
                  onChange={(e) => setCreatingName(e.target.value)}
                  placeholder={creatingKind === 'note' ? 'Note title...' : 'Folder name...'}
                  className="min-w-0 flex-1 rounded-md border border-neutral-200 bg-[#F8F8F7] px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-400 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-100"
                />
                <button
                  type="submit"
                  disabled={!creatingName.trim()}
                  className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Create
                </button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>

        <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2.5">
          <h3 className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">{hasFilters ? 'Search results' : 'Files'}</h3>
          {hasFilters ? (
            <span role="status" className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
              {searchResults.length} {searchResults.length === 1 ? 'note' : 'notes'}
            </span>
          ) : Object.values(expandedFolders).some(Boolean) && (
            <button type="button" onClick={() => setExpandedFolders({})} className="rounded px-1 py-0.5 text-xs text-neutral-600 hover:underline dark:text-neutral-400">
              Collapse folders
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <div key={hasFilters ? 'results' : 'tree'} className="folio-vault-file-view">
            {hasFilters ? (
              searchResults.length ? (
                <div className="space-y-0.5">{searchResults.map(({ path, name }) => renderNoteRow(path, name))}</div>
              ) : (
                <div className="space-y-2 px-2 py-4 text-sm text-neutral-600 dark:text-neutral-400">
                  <p>No matching notes.</p>
                  <button type="button" onClick={clearFilters} className="rounded text-xs font-medium text-[var(--folio-ink)] hover:underline">Clear filters</button>
                </div>
              )
            ) : vault.tree.length ? (
              <div className="space-y-0.5">{vault.tree.map((node) => renderTreeNode(node))}</div>
            ) : (
              <div className="space-y-2 px-2 py-4 text-sm text-neutral-600 dark:text-neutral-400">
                <p>No Markdown notes yet.</p>
                <button type="button" onClick={() => startCreate('note')} className="rounded text-xs font-medium text-[var(--folio-ink)] hover:underline">Create a note</button>
              </div>
            )}
          </div>
        </div>
      </aside>

      <section aria-label="Note editor" data-mobile-active={!showMobileFiles} className={`folio-vault-editor ${showMobileFiles ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-1 flex-col bg-white md:flex dark:bg-[#191918]`}>
        {!activeNote ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <FileText className="h-8 w-8 text-neutral-300 dark:text-neutral-700" />
            <h2 className="mt-3 font-display text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {vault.isLoadingNote ? 'Loading note…' : 'Open a note'}
            </h2>
            <button
              type="button"
              onClick={() => startCreate('note', '')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Note</span>
            </button>
          </div>
        ) : (
          <>
            {/* Note Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-neutral-200/80 px-4 py-2.5 dark:border-neutral-800 lg:px-8">
              {/* Breadcrumb */}
              <div className="flex min-w-0 items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                <button type="button" onClick={() => setMobileFilesOpen(true)} className="folio-vault-action mr-1 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-medium text-[var(--folio-ink)] hover:bg-[var(--folio-tint)] md:hidden">
                  <ArrowLeft aria-hidden="true" className="size-3.5" />
                  Files
                </button>
                <span className="truncate">{vault.vaultName}</span>
                {breadcrumbSegments.map((seg, idx) => (
                  <React.Fragment key={`${seg}-${idx}`}>
                    <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                      /
                    </span>
                    <span className="truncate">{seg}</span>
                  </React.Fragment>
                ))}
                <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                  /
                </span>
                <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                  {activeNote.title}.md
                </span>
              </div>

              {/* Controls: Blocks | Markdown, Save Status, Reload/Download, Delete */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Editor Mode Switcher */}
                <div className="flex items-center gap-0.5 rounded-lg bg-neutral-100/90 p-0.5 dark:bg-neutral-800/80">
                  {(
                    [
                      { id: 'blocks', label: 'Blocks', icon: <FileText className="h-3 w-3" /> },
                      { id: 'markdown', label: 'Markdown', icon: <Code2 className="h-3 w-3" /> },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setEditorMode(m.id)}
                      className={`relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        editorMode === m.id
                          ? 'text-neutral-900 dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'
                      }`}
                    >
                      {editorMode === m.id && (
                        <motion.span
                          layoutId={`obsidian-editor-mode-${switcherId}`}
                          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                          className="absolute inset-0 rounded-md bg-white shadow-2xs dark:bg-[#191918]"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        {m.icon}
                        <span>{m.label}</span>
                      </span>
                    </button>
                  ))}
                </div>

                {/* Save / Disk Status */}
                {activeNote.isSaving ? (
                  <span className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    <span>Saving</span>
                  </span>
                ) : activeNote.dirty ? (
                  <button
                    type="button"
                    onClick={() => void vault.saveNoteNow(activeNote.path)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                    title={isLive ? 'Save to local .md file (⌘S)' : 'Download updated .md file (⌘S)'}
                  >
                    {isLive ? (
                      <Save className="h-3.5 w-3.5" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{isLive ? 'Save' : 'Export .md'}</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{isLive ? 'Saved' : 'Loaded'}</span>
                  </span>
                )}

                {/* Reload from Disk (live mode) or Export copy */}
                {isLive ? (
                  <button
                    type="button"
                    onClick={() => void vault.reloadNoteFromDisk(activeNote.path)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                    title="Reload latest version from disk"
                    aria-label="Reload from disk"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => vault.downloadNote(activeNote.path)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                    title="Download .md file"
                    aria-label="Download Markdown file"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* Delete Note */}
                {confirmDeletePath === activeNote.path ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeletePath(null);
                        void vault.deleteNote(activeNote.path);
                      }}
                      className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePath(null)}
                      className="rounded-md px-1.5 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeletePath(activeNote.path)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-400 dark:hover:border-red-900 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    title="Delete note"
                    aria-label="Delete note"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Note Body */}
            <div className="flex-1 overflow-y-auto">
              <div
                className={
                  fullWidth
                    ? 'w-full max-w-none px-6 py-6 lg:px-10'
                    : 'mx-auto max-w-[820px] px-6 py-7 lg:px-10'
                }
              >
                {/* Note Title (Click to rename .md file) */}
                <div className="mb-2">
                  {isRenamingNote ? (
                    <form
                      onSubmit={handleCommitRename}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={handleCommitRename}
                        autoFocus
                        className="w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1 font-display text-2xl font-semibold tracking-tight text-neutral-900 outline-none focus:border-blue-500 dark:border-neutral-700 dark:text-neutral-50 sm:text-3xl"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-neutral-900 p-1.5 text-white dark:bg-blue-600"
                        aria-label="Save title"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setRenameDraft(activeNote.title);
                        setIsRenamingNote(true);
                      }}
                      className="group inline-flex max-w-full items-center gap-2 text-left"
                      title="Click to rename .md file"
                    >
                      <h1 className="truncate font-display text-2xl font-semibold tracking-tight text-neutral-900 group-hover:underline dark:text-neutral-50 sm:text-3xl">
                        {activeNote.title}
                      </h1>
                    </button>
                  )}
                </div>

                {/* Quiet Inline Metadata Strip (no pills) */}
                <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                  <span className="font-mono tabular-nums">
                    {activeWordCount} word{activeWordCount === 1 ? '' : 's'}
                  </span>
                  {activeNote.lastModified > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatShortTimestamp(activeNote.lastModified)}
                      </span>
                    </>
                  )}
                  {activeNote.tags.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        {activeNote.tags.map((tag) => {
                          const tTheme = getTaskTagColorTheme(tag, customTagColors);
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() =>
                                setTagFilter((curr) =>
                                  curr.toLowerCase() === tag.toLowerCase()
                                    ? 'All'
                                    : tag
                                )
                              }
                              className={`font-medium hover:underline ${tTheme.textClass}`}
                            >
                              #{tag}
                            </button>
                          );
                        })}
                      </span>
                    </>
                  )}
                  {isLive && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {vault.autoSave ? 'Auto-save on' : 'Manual save (⌘S)'}
                      </span>
                    </>
                  )}
                </div>

                {/* Collapsible YAML Frontmatter Properties */}
                {activeFrontmatterProps.length > 0 && (
                  <div className="mb-5 rounded-lg border border-neutral-200/80 bg-[#F8F8F7] dark:border-neutral-800 dark:bg-[#20201E]">
                    <div className="flex items-center justify-between px-3 py-2">
                      <button
                        type="button"
                        onClick={() => setShowFrontmatter((v) => !v)}
                        className="flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
                      >
                        {showFrontmatter ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        <span>Properties</span>
                        <span className="font-mono text-[11px] tabular-nums text-neutral-400">
                          {activeFrontmatterProps.length}
                        </span>
                      </button>
                      {editorMode === 'blocks' && (
                        <button
                          type="button"
                          onClick={() => setEditorMode('markdown')}
                          className="text-[11px] text-neutral-400 hover:text-neutral-700 hover:underline dark:hover:text-neutral-200"
                        >
                          Edit YAML
                        </button>
                      )}
                    </div>
                    {showFrontmatter && (
                      <div className="divide-y divide-neutral-200/60 border-t border-neutral-200/80 px-3 py-1 dark:divide-neutral-800/80 dark:border-neutral-800">
                        {activeFrontmatterProps.map((prop) => (
                          <div
                            key={prop.key}
                            className="flex items-baseline gap-4 py-1.5 text-xs"
                          >
                            <span className="w-28 shrink-0 truncate font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                              {prop.key}
                            </span>
                            <span className="min-w-0 flex-1 break-words text-neutral-800 dark:text-neutral-200">
                              {prop.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Dual-Mode Editor Surface */}
                {editorMode === 'blocks' ? (
                  <BlockEditor
                    key={activeNote.path}
                    blocks={activeNote.blocks}
                    onChange={(nextBlocks) =>
                      vault.updateNoteBlocks(activeNote.path, nextBlocks)
                    }
                  />
                ) : (
                  <textarea
                    value={activeNote.rawMarkdown}
                    onChange={(e) =>
                      vault.updateNoteRawMarkdown(activeNote.path, e.target.value)
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        const target = e.currentTarget;
                        const start = target.selectionStart;
                        const end = target.selectionEnd;
                        const nextVal =
                          activeNote.rawMarkdown.slice(0, start) +
                          '  ' +
                          activeNote.rawMarkdown.slice(end);
                        vault.updateNoteRawMarkdown(activeNote.path, nextVal);
                        window.setTimeout(() => {
                          target.selectionStart = target.selectionEnd = start + 2;
                        }, 0);
                      }
                    }}
                    placeholder="Write Markdown..."
                    spellCheck={false}
                    className="min-h-[460px] w-full resize-y rounded-lg border border-neutral-200 bg-[#F8F8F7] p-4 font-mono text-[13px] leading-relaxed text-neutral-800 outline-none transition-colors focus:border-neutral-400 dark:border-neutral-800 dark:bg-[#20201E] dark:text-neutral-200 dark:focus:border-neutral-600"
                  />
                )}

                {/* Outgoing [[Wikilinks]] & Incoming Backlinks */}
                {(activeNote.outgoingLinks.length > 0 ||
                  vault.backlinksForActive.length > 0) && (
                  <div className="mt-8 space-y-5 border-t border-neutral-200 pt-6 dark:border-neutral-800">
                    {activeNote.outgoingLinks.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                          <Link2 className="h-3.5 w-3.5" />
                          <span>Linked Notes</span>
                          <span className="font-mono tabular-nums text-neutral-400">
                            {activeNote.outgoingLinks.length}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                          {activeNote.outgoingLinks.map((link) => {
                            const resolved = vault.resolveWikilink(link.target);
                            return (
                              <button
                                key={link.raw}
                                type="button"
                                onClick={() =>
                                  void vault.openOrCreateWikilink(link.target)
                                }
                                className={`inline-flex items-center gap-1 font-medium hover:underline ${
                                  resolved
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-neutral-500 dark:text-neutral-400'
                                }`}
                                title={
                                  resolved
                                    ? `Open ${resolved}`
                                    : `Create new note "${link.target}.md"`
                                }
                              >
                                <span>{link.alias || link.target}</span>
                                {!resolved && (
                                  <span className="text-[10px] font-normal text-neutral-400">
                                    (create)
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {vault.backlinksForActive.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                          <span>Backlinks</span>
                          <span className="font-mono tabular-nums text-neutral-400">
                            {vault.backlinksForActive.length}
                          </span>
                        </div>
                        <div className="divide-y divide-neutral-200/70 rounded-lg border border-neutral-200/80 bg-[#F8F8F7] dark:divide-neutral-800 dark:border-neutral-800 dark:bg-[#20201E]">
                          {vault.backlinksForActive.map((bl) => (
                            <button
                              key={bl.sourcePath}
                              type="button"
                              onClick={() => void vault.selectNote(bl.sourcePath)}
                              className="block w-full px-3 py-2 text-left transition-colors hover:bg-neutral-100/80 dark:hover:bg-neutral-800/60"
                            >
                              <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                                {bl.sourceTitle}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                                {bl.snippet}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </section>
      </div>
    </div>
  );
};
