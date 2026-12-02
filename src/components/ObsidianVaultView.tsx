import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowDownToLine,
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

export const ObsidianVaultView: React.FC<ObsidianVaultViewProps> = ({
  vault,
  fullWidth = false,
}) => {
  const [editorMode, setEditorMode] = useState<'blocks' | 'markdown'>('blocks');
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string>('All');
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

  // Filter vault tree recursively by search query and #tag filter
  const filteredTree = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeTagLower = tagFilter === 'All' ? null : tagFilter.toLowerCase();

    if (!q && !activeTagLower) return vault.tree;

    const filterNodes = (nodes: ObsidianVaultNode[]): ObsidianVaultNode[] => {
      const result: ObsidianVaultNode[] = [];
      for (const node of nodes) {
        if (node.kind === 'folder') {
          const filteredChildren = filterNodes(node.children || []);
          const folderMatchesQuery =
            !activeTagLower && Boolean(q) && node.name.toLowerCase().includes(q);
          if (filteredChildren.length > 0 || folderMatchesQuery) {
            result.push({
              ...node,
              children: filteredChildren,
            });
          }
        } else {
          const noteRecord = vault.notesByPath[node.path];
          const matchesTag =
            !activeTagLower ||
            Boolean(
              noteRecord?.tags.some((t) => t.toLowerCase() === activeTagLower)
            );
          if (!matchesTag) continue;

          if (!q) {
            result.push(node);
            continue;
          }
          const inName = node.path.toLowerCase().includes(q);
          const inBody = noteRecord?.rawMarkdown.toLowerCase().includes(q) ?? false;
          if (inName || inBody) {
            result.push(node);
          }
        }
      }
      return result;
    };

    return filterNodes(vault.tree);
  }, [vault.tree, vault.notesByPath, searchQuery, tagFilter]);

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
      await vault.createNote(creatingTargetFolder, clean);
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

  const renderTreeNode = (node: ObsidianVaultNode, depth = 0) => {
    const paddingLeft = 10 + depth * 14;

    if (node.kind === 'folder') {
      const isForceExpanded = Boolean(searchQuery.trim() || tagFilter !== 'All');
      const isExpanded = isForceExpanded || Boolean(expandedFolders[node.path]);
      const childCount = node.children?.length || 0;

      return (
        <div key={node.path}>
          <div
            style={{ paddingLeft }}
            className="group flex items-center justify-between gap-1 rounded-md py-1 pr-1.5 text-[13px] text-neutral-700 transition-colors hover:bg-neutral-200/50 dark:text-neutral-300 dark:hover:bg-neutral-800/60"
          >
            <button
              type="button"
              onClick={() =>
                setExpandedFolders((prev) => ({
                  ...prev,
                  [node.path]: !prev[node.path],
                }))
              }
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <motion.span
                animate={{ rotate: isExpanded ? 90 : 0 }}
                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                className="shrink-0 text-neutral-400"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </motion.span>
              {isExpanded ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
              )}
              <span className="truncate font-medium">{node.name}</span>
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              <span className="font-mono text-[10px] tabular-nums text-neutral-400 group-hover:hidden">
                {childCount}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startCreate('note', node.path);
                }}
                className="hidden rounded p-0.5 text-neutral-400 hover:bg-neutral-300/60 hover:text-neutral-800 group-hover:flex dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
                title={`New note inside ${node.name}`}
                aria-label={`New note inside ${node.name}`}
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>

          {isExpanded && node.children && node.children.length > 0 && (
            <div className="space-y-0.5">
              {node.children.map((child) => renderTreeNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const isSelected = vault.activeNotePath === node.path;
    const noteRec = vault.notesByPath[node.path];
    const displayName = getNoteBaseName(node.name);

    return (
      <button
        key={node.path}
        type="button"
        onClick={() => void vault.selectNote(node.path)}
        style={{ paddingLeft: paddingLeft + 16 }}
        className={`group flex w-full items-center justify-between gap-2 rounded-md py-1 pr-2 text-left text-[13px] transition-colors ${
          isSelected
            ? 'bg-neutral-200/80 font-medium text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
            : 'text-neutral-600 hover:bg-neutral-200/50 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800/60 dark:hover:text-neutral-100'
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <FileText
            className={`h-3.5 w-3.5 shrink-0 ${
              isSelected
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-neutral-400 dark:text-neutral-500'
            }`}
          />
          <span className="truncate">{displayName}</span>
        </span>
        {noteRec?.dirty && (
          <span
            className="shrink-0 text-[10px] font-medium text-amber-600 dark:text-amber-400"
            title="Unsaved changes"
          >
            Edited
          </span>
        )}
      </button>
    );
  };

  // Hidden directory upload input for iframe / non-Chromium fallback
  const hiddenFallbackInput = (
    <input
      ref={fallbackInputRef}
      type="file"
      // @ts-expect-error webkitdirectory is a non-standard attribute supported across Chromium, Firefox, Safari
      webkitdirectory=""
      directory=""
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
      <div className="mx-auto max-w-[760px] px-6 py-12 lg:px-10">
        {hiddenFallbackInput}

        <div className="space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <span>Local Markdown</span>
              <span aria-hidden="true">·</span>
              <span>Two-way sync</span>
              <span aria-hidden="true">·</span>
              <span>Works alongside Google Drive</span>
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50 sm:text-3xl">
              {isReconnect
                ? `Reconnect "${vault.vaultName}"`
                : 'Connect your Obsidian Vault'}
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
              {isReconnect
                ? 'Your browser requires a quick permission confirmation after reload before reading and saving local .md files again.'
                : 'Open any local Obsidian vault folder from your computer to browse folders, edit notes in Block or raw Markdown mode, follow wikilinks, and save changes straight back to disk.'}
            </p>
          </div>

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
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isReconnect ? (
              <>
                <button
                  type="button"
                  onClick={() => void vault.reconnectSavedVault()}
                  disabled={vault.isScanning}
                  className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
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
                  <span>Choose Another Vault</span>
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
                    className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {vault.isScanning ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" />
                    )}
                    <span>Connect Obsidian Vault</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={triggerFallbackPicker}
                    disabled={vault.isScanning}
                    className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    {vault.isScanning ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="h-3.5 w-3.5" />
                    )}
                    <span>Open Vault Folder</span>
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
                    <span>Import Folder Copy</span>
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
                    Embedded preview frames restrict direct disk writes. Use{' '}
                    <strong className="font-medium text-neutral-800 dark:text-neutral-200">
                      Open Vault Folder
                    </strong>{' '}
                    to browse, edit, and export .md files here, or open Folio in a standalone browser tab for live two-way saving.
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
                  Your browser does not support direct File System Access writes. Use{' '}
                  <strong className="font-medium text-neutral-800 dark:text-neutral-200">
                    Open Vault Folder
                  </strong>{' '}
                  to browse and edit notes with one-click .md export, or open Folio in Chrome or Edge for live two-way disk sync.
                </span>
              )}
            </div>
          )}

          {/* Quiet Capability Breakdown (no nested cards) */}
          <div className="grid grid-cols-1 gap-6 border-t border-neutral-200 pt-6 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400 sm:grid-cols-3">
            <div className="space-y-1">
              <div className="font-display text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Lossless Markdown
              </div>
              <p className="leading-relaxed">
                Preserves YAML frontmatter, Obsidian callouts, checklists, and code blocks across Block and Markdown modes.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-display text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Wikilinks &amp; Backlinks
              </div>
              <p className="leading-relaxed">
                Follow [[note links]] across folders, create missing notes in one click, and inspect incoming backlinks.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-display text-sm font-medium text-neutral-900 dark:text-neutral-100">
                Private &amp; Local
              </div>
              <p className="leading-relaxed">
                Your Obsidian notes stay strictly on your device—completely separate from your Google Drive sync.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // CONNECTED TWO-PANE OBSIDIAN VAULT WORKSPACE
  // ============================================================================
  const isLive = vault.mode === 'live-fs';

  return (
    <div className="flex h-full min-h-[calc(100vh-3rem)] flex-col md:flex-row">
      {hiddenFallbackInput}

      {/* LEFT VAULT EXPLORER PANE */}
      <aside className="flex w-full shrink-0 flex-col border-b border-neutral-200 bg-[#F8F8F7] dark:border-neutral-800 dark:bg-[#20201E] md:w-64 md:border-b-0 md:border-r lg:w-72">
        {/* Vault Header */}
        <div className="flex items-center justify-between gap-2 border-b border-neutral-200/80 px-3 py-2.5 dark:border-neutral-800">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
              <span className="truncate font-display text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                {vault.vaultName || 'Obsidian Vault'}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              <span className="font-mono tabular-nums">
                {vault.notePaths.length} note{vault.notePaths.length === 1 ? '' : 's'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{isLive ? 'Live disk' : 'Imported'}</span>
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

        {/* Search & Tag Filter */}
        <div className="space-y-2 border-b border-neutral-200/80 px-2.5 py-2.5 dark:border-neutral-800">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter notes..."
              className="w-full rounded-lg border border-neutral-200/90 bg-white py-1.5 pl-8 pr-7 text-xs text-neutral-800 outline-none transition-colors focus:border-neutral-400 dark:border-neutral-800 dark:bg-[#191918] dark:text-neutral-200 dark:focus:border-neutral-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Clear search"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {vault.allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setTagFilter('All')}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tagFilter === 'All'
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                    : 'bg-neutral-200/70 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
                }`}
              >
                All tags
              </button>
              {vault.allTags.slice(0, 12).map((tag) => {
                const theme = getTaskTagColorTheme(tag, customTagColors);
                const isActive = tagFilter.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setTagFilter((curr) =>
                        curr.toLowerCase() === tag.toLowerCase() ? 'All' : tag
                      )
                    }
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      isActive ? theme.filterActiveClass : theme.filterInactiveClass
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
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

        {/* Folder & Note Tree */}
        <div className="max-h-64 flex-1 overflow-y-auto px-1.5 py-2 md:max-h-none">
          {filteredTree.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
              {vault.notePaths.length === 0 ? (
                <div className="space-y-2">
                  <p>No Markdown notes in this vault yet.</p>
                  <button
                    type="button"
                    onClick={() => startCreate('note', '')}
                    className="inline-flex items-center gap-1 rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-blue-600"
                  >
                    <Plus className="h-3 w-3" />
                    <span>New Note</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <p>No notes match the current filter.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setTagFilter('All');
                    }}
                    className="font-medium text-neutral-800 hover:underline dark:text-neutral-200"
                  >
                    Clear filters
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredTree.map((node) => renderTreeNode(node, 0))}
            </div>
          )}
        </div>
      </aside>

      {/* RIGHT NOTE EDITOR CANVAS */}
      <section className="flex min-w-0 flex-1 flex-col bg-white dark:bg-[#191918]">
        {vault.error && (
          <div className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50/90 px-4 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
            <span className="truncate">{vault.error}</span>
            <button
              type="button"
              onClick={vault.clearError}
              className="shrink-0 font-medium underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {!activeNote ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <FileText className="h-8 w-8 text-neutral-300 dark:text-neutral-700" />
            <h2 className="mt-3 font-display text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {vault.isLoadingNote ? 'Loading note...' : 'Select a note to edit'}
            </h2>
            <p className="mt-1 max-w-sm text-xs text-neutral-500 dark:text-neutral-400">
              Choose any Markdown file from the vault tree on the left or create a blank note.
            </p>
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
  );
};
