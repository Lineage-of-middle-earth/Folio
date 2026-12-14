import { IS_ARTIFACT, FULL_APP_URL } from '../lib/artifactMode';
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
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  Database,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Hash,
  Home,
  Link2,
  ListTree,
  Network,
  Palette,
  Plus,
  RefreshCw,
  Save,
  Search,
  SquarePlus,
  Table2,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import { ObsidianVaultNode } from '../types/workspace';
import { ObsidianVaultController } from '../hooks/useObsidianVault';
import {
  countNotesInNode,
  parseNestedNoteInput,
  sanitizeFolderSegment,
} from '../lib/obsidianVaultFs';
import {
  countWords,
  getNoteBaseName,
  getParentFolderPath,
  normalizeObsidianTag,
  parseFrontmatterProperties,
  splitFrontmatter,
} from '../lib/obsidianMarkdown';
import {
  TASK_TAG_COLOR_PALETTE,
  TaskTagColorKey,
  getTaskTagColorTheme,
  loadCustomTagColors,
  loadProjectTags,
  saveCustomTagColor,
  saveProjectTags,
} from '../lib/tagColors';
import { useWikiLinks } from '../lib/wikiLinkContext';
import { BlockEditor } from './BlockEditor';
import { ObsidianCalloutRichView } from './ObsidianCalloutRichView';
import { ObsidianDatabaseView } from './ObsidianDatabaseView';
import { ObsidianGraphView } from './ObsidianGraphView';
import { ObsidianQueryView } from './ObsidianQueryView';
import './ObsidianVaultView.css';

interface ObsidianVaultViewProps {
  vault: ObsidianVaultController;
  fullWidth?: boolean;
}

const EXPLORER_WIDTH_KEY = 'folio_obsidian_explorer_width_v1';
const OUTLINE_OPEN_KEY = 'folio_obsidian_outline_open_v1';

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
      transition={{ duration: reduceMotion ? 0 : 0.18, ease: vaultEase }}
      className="overflow-hidden"
    >
      <div className="folio-vault-tree-guide space-y-0.5 py-0.5">{children}</div>
    </motion.div>
  );
}

export const ObsidianVaultView: React.FC<ObsidianVaultViewProps> = ({
  vault,
  fullWidth = false,
}) => {
  const [editorMode, setEditorMode] = useState<'blocks' | 'markdown'>('blocks');
  const [vaultHomeView, setVaultHomeView] = useState<'overview' | 'database' | 'graph'>('overview');
  const [showNoteGraphOverlay, setShowNoteGraphOverlay] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [showVaultSwitcher, setShowVaultSwitcher] = useState(false);
  const [showFrontmatter, setShowFrontmatter] = useState(false);
  const [showOutline, setShowOutline] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(OUTLINE_OPEN_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  // Resizable explorer pane width (desktop)
  const [explorerWidth, setExplorerWidth] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(EXPLORER_WIDTH_KEY));
      return Number.isFinite(raw) && raw >= 240 && raw <= 440 ? raw : 300;
    } catch {
      return 300;
    }
  });
  const [isResizingExplorer, setIsResizingExplorer] = useState(false);

  // Inline note/base/folder creation state
  const [creatingKind, setCreatingKind] = useState<'note' | 'base' | 'folder' | null>(null);
  const [creatingTargetFolder, setCreatingTargetFolder] = useState<string>('');
  const [creatingName, setCreatingName] = useState('');

  // Inline note rename state
  const [isRenamingNote, setIsRenamingNote] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const vaultSwitcherRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const switcherId = useId();
  const [customTagColors, setCustomTagColors] = useState<Record<string, TaskTagColorKey>>(
    () => loadCustomTagColors()
  );
  const vaultTagStorageId = `obsidian_${vault.activeVaultId || vault.vaultName || 'default'}`;
  const [savedVaultTags, setSavedVaultTags] = useState<string[]>(() =>
    loadProjectTags(vaultTagStorageId)
  );
  const [showNoteTagMenu, setShowNoteTagMenu] = useState(false);
  const [noteTagDraft, setNoteTagDraft] = useState('');
  const [colorPickerTag, setColorPickerTag] = useState<string | null>(null);
  const noteTagMenuRef = useRef<HTMLDivElement>(null);
  const wikiLinks = useWikiLinks();

  useEffect(() => {
    setSavedVaultTags(loadProjectTags(vaultTagStorageId));
  }, [vaultTagStorageId]);

  useEffect(() => {
    const onTagColorsUpdated = () => {
      setCustomTagColors(loadCustomTagColors());
    };
    window.addEventListener('folio-tag-colors-updated', onTagColorsUpdated);
    return () => window.removeEventListener('folio-tag-colors-updated', onTagColorsUpdated);
  }, []);

  useEffect(() => {
    if (!showNoteTagMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        noteTagMenuRef.current &&
        !noteTagMenuRef.current.contains(e.target as Node)
      ) {
        setShowNoteTagMenu(false);
        setColorPickerTag(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [showNoteTagMenu]);

  const combinedVaultTags = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of [...savedVaultTags, ...vault.allTags]) {
      const clean = normalizeObsidianTag(t);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    }
    return Array.from(seen.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' })
    );
  }, [savedVaultTags, vault.allTags]);

  const rememberVaultTag = (rawTag: string): string | null => {
    const clean = normalizeObsidianTag(rawTag);
    if (!clean || /^\d+$/.test(clean)) return null;
    if (!savedVaultTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      const next = [...savedVaultTags, clean];
      try {
        saveProjectTags(vaultTagStorageId, next);
      } catch {
        // ignore storage errors
      }
      setSavedVaultTags(next);
    }
    return clean;
  };

  const handleAssignTagToActiveNote = (rawTag: string) => {
    if (!vault.activeNotePath) return;
    const clean = rememberVaultTag(rawTag);
    if (!clean) return;
    vault.addTagToNote(vault.activeNotePath, clean);
    setNoteTagDraft('');
  };

  const handleSetTagColor = (tag: string, colorKey: TaskTagColorKey) => {
    const next = saveCustomTagColor(tag, colorKey);
    setCustomTagColors(next);
    setColorPickerTag(null);
  };

  // Persist outline toggle
  const toggleOutline = () => {
    setShowOutline((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(OUTLINE_OPEN_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Close vault switcher on outside click
  useEffect(() => {
    if (!showVaultSwitcher) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        vaultSwitcherRef.current &&
        !vaultSwitcherRef.current.contains(e.target as Node)
      ) {
        setShowVaultSwitcher(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [showVaultSwitcher]);

  // Explorer resize drag listener
  useEffect(() => {
    if (!isResizingExplorer) return;
    const handleMouseMove = (e: MouseEvent) => {
      const aside = document.querySelector<HTMLElement>('.folio-vault-files');
      if (!aside) return;
      const left = aside.getBoundingClientRect().left;
      const nextWidth = Math.min(440, Math.max(240, Math.round(e.clientX - left)));
      setExplorerWidth(nextWidth);
    };
    const handleMouseUp = () => {
      setIsResizingExplorer(false);
      try {
        localStorage.setItem(EXPLORER_WIDTH_KEY, String(explorerWidth));
      } catch {
        // ignore
      }
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [explorerWidth, isResizingExplorer]);

  // Reset rename/delete/tag popovers when switching notes or vaults
  useEffect(() => {
    setIsRenamingNote(false);
    setConfirmDeletePath(null);
    setShowNoteTagMenu(false);
    setColorPickerTag(null);
  }, [vault.activeNotePath, vault.activeVaultId]);

  // Reset filters when switching vaults
  useEffect(() => {
    setSearchQuery('');
    setTagFilter('');
    setCreatingKind(null);
    setCreatingName('');
  }, [vault.activeVaultId]);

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

  // Keyboard shortcuts: Cmd/Ctrl+S to save, Alt+N to create new file
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (!vault.activeNotePath) return;
        e.preventDefault();
        void vault.saveNoteNow(vault.activeNotePath);
      } else if (
        e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        e.key.toLowerCase() === 'n' &&
        (vault.mode === 'live-fs' || vault.mode === 'fallback-import')
      ) {
        e.preventDefault();
        setCreatingKind('note');
        setCreatingTargetFolder(
          vault.activeNotePath ? getParentFolderPath(vault.activeNotePath) : ''
        );
        setCreatingName('');
        setMobileFilesOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [vault]);

  const query = useDeferredValue(searchQuery.trim().toLowerCase());
  const isTagSearch = query.startsWith('#');
  const cleanTagQuery = isTagSearch ? query.slice(1) : query;
  const matchingSearchTags = useMemo(() => {
    if (!query) return [];
    return combinedVaultTags
      .filter((t) => {
        const lower = t.toLowerCase();
        return cleanTagQuery ? lower.includes(cleanTagQuery) : isTagSearch;
      })
      .slice(0, 8);
  }, [cleanTagQuery, combinedVaultTags, isTagSearch, query]);

  const hasFilters = Boolean(searchQuery.trim() || tagFilter);
  const searchResults = useMemo(() => {
    if (!query && !tagFilter) return [];
    const noteMatches = vault.notePaths.flatMap((path) => {
      const note = vault.notesByPath[path];
      if (
        tagFilter &&
        !note?.tags.some(
          (tag) =>
            tag.toLowerCase() === tagFilter.toLowerCase() ||
            tag.toLowerCase().startsWith(`${tagFilter.toLowerCase()}/`)
        )
      ) {
        return [];
      }
      if (!query) return [{ path, name: getNoteBaseName(path.split('/').at(-1) ?? path), rank: 0 }];

      const lowerPath = path.toLowerCase();
      const name = getNoteBaseName(path.split('/').at(-1) ?? path);
      const lowerName = name.toLowerCase();
      const matchesTag = note?.tags.some((tag) =>
        tag.toLowerCase().includes(cleanTagQuery)
      );

      if (isTagSearch) {
        return matchesTag ? [{ path, name, rank: 0 }] : [];
      }
      if (lowerName === query) return [{ path, name, rank: 0 }];
      if (lowerName.startsWith(query)) return [{ path, name, rank: 1 }];
      if (matchesTag) return [{ path, name, rank: 2 }];
      if (lowerName.includes(query)) return [{ path, name, rank: 3 }];
      if (lowerPath.includes(query)) return [{ path, name, rank: 4 }];
      if (note?.rawMarkdown.toLowerCase().includes(query)) return [{ path, name, rank: 5 }];
      return [];
    });
    const baseMatches =
      !tagFilter && !isTagSearch
        ? vault.basePaths.flatMap((path) => {
            const fileName = path.split('/').at(-1) ?? path;
            const title = fileName.replace(/\.base$/i, '');
            const lowerName = title.toLowerCase();
            if (!query || lowerName === query) return [{ path, name: title, rank: 0 }];
            if (lowerName.startsWith(query)) return [{ path, name: title, rank: 1 }];
            if (lowerName.includes(query) || path.toLowerCase().includes(query))
              return [{ path, name: title, rank: 2 }];
            return [];
          })
        : [];
    return [...noteMatches, ...baseMatches].sort(
      (a, b) => a.rank - b.rank || a.path.localeCompare(b.path)
    );
  }, [cleanTagQuery, isTagSearch, query, tagFilter, vault.basePaths, vault.notePaths, vault.notesByPath]);

  const openNote = (path: string) => {
    setMobileFilesOpen(false);
    void vault.selectNote(path);
  };

  const openNoteInNewTab = (path: string) => {
    setMobileFilesOpen(false);
    void vault.openNoteInNewTab(path);
  };

  const openNoteInBrowserTab = (path: string, vaultId?: string | null) => {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('view', 'obsidian');
    if (vaultId) {
      url.searchParams.set('vault', vaultId);
    }
    url.searchParams.set('note', path);
    window.open(url.toString(), '_blank', 'noopener,noreferrer');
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

  const expandFolderChain = (folderPath: string) => {
    if (!folderPath) return;
    const segments = folderPath.split('/').filter(Boolean);
    setExpandedFolders((prev) => {
      const next = { ...prev };
      let acc = '';
      for (const seg of segments) {
        acc = acc ? `${acc}/${seg}` : seg;
        next[acc] = true;
      }
      return next;
    });
  };

  const startCreate = (kind: 'note' | 'base' | 'folder', targetFolder = '') => {
    setCreatingKind(kind);
    setCreatingTargetFolder(targetFolder);
    setCreatingName('');
    setMobileFilesOpen(true);
    if (targetFolder) {
      expandFolderChain(targetFolder);
    }
  };

  const createPreviewPath = useMemo(() => {
    if (!creatingKind) return '';
    const trimmed = creatingName.trim();
    if (!trimmed) return '';
    if (creatingKind === 'note') {
      const parsed = parseNestedNoteInput(creatingTargetFolder, trimmed);
      if (!parsed.noteName) return '';
      return parsed.folderPath
        ? `${parsed.folderPath}/${parsed.noteName}.md`
        : `${parsed.noteName}.md`;
    }
    if (creatingKind === 'base') {
      const parsed = parseNestedNoteInput(
        creatingTargetFolder,
        trimmed.replace(/\.base$/i, '')
      );
      if (!parsed.noteName) return '';
      return parsed.folderPath
        ? `${parsed.folderPath}/${parsed.noteName}.base`
        : `${parsed.noteName}.base`;
    }
    const cleanParent = creatingTargetFolder.replace(/^\/+|\/+$/g, '');
    const segs = trimmed
      .replace(/\\/g, '/')
      .split('/')
      .map(sanitizeFolderSegment)
      .filter((s) => s && s !== '.' && s !== '..');
    if (segs.length === 0) return '';
    return [...(cleanParent ? cleanParent.split('/').filter(Boolean) : []), ...segs].join('/');
  }, [creatingKind, creatingName, creatingTargetFolder]);

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = creatingName.trim();
    if (!clean || !creatingKind) return;
    if (creatingKind === 'note') {
      const path = await vault.createNote(creatingTargetFolder, clean);
      if (!path) return;
      const parent = getParentFolderPath(path);
      if (parent) expandFolderChain(parent);
      setMobileFilesOpen(false);
    } else if (creatingKind === 'base') {
      const path = await vault.createBaseFile(creatingTargetFolder, clean);
      if (!path) return;
      const parent = getParentFolderPath(path);
      if (parent) expandFolderChain(parent);
      setMobileFilesOpen(false);
    } else {
      const createdFolder = await vault.createFolder(creatingTargetFolder, clean);
      if (!createdFolder) return;
      expandFolderChain(createdFolder);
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

  const allFoldersExpanded = useMemo(
    () =>
      vault.folderPaths.length > 0 &&
      vault.folderPaths.every((fp) => expandedFolders[fp]),
    [expandedFolders, vault.folderPaths]
  );

  const toggleExpandAllFolders = () => {
    if (allFoldersExpanded) {
      setExpandedFolders({});
    } else {
      const next: Record<string, boolean> = {};
      vault.folderPaths.forEach((fp) => {
        next[fp] = true;
      });
      setExpandedFolders(next);
    }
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

  const activeHeadings = useMemo(() => {
    if (!activeNote) return [];
    return activeNote.blocks
      .filter(
        (b) =>
          (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') &&
          b.content.trim().length > 0
      )
      .map((b) => ({
        id: b.id,
        level: b.type === 'h1' ? 1 : b.type === 'h2' ? 2 : 3,
        text: b.content.trim(),
      }));
  }, [activeNote]);

  const scrollToHeadingBlock = (blockId: string) => {
    if (editorMode === 'markdown') {
      setEditorMode('blocks');
      window.setTimeout(() => {
        const el = editorScrollRef.current?.querySelector<HTMLElement>(
          `[data-block-id="${CSS.escape(blockId)}"]`
        );
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      return;
    }
    const el = editorScrollRef.current?.querySelector<HTMLElement>(
      `[data-block-id="${CSS.escape(blockId)}"]`
    );
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const breadcrumbSegments = useMemo(() => {
    if (!vault.activeNotePath) return [];
    const parent = getParentFolderPath(vault.activeNotePath);
    return parent ? parent.split('/') : [];
  }, [vault.activeNotePath]);

  const topLevelFolders = useMemo(
    () => vault.tree.filter((n) => n.kind === 'folder'),
    [vault.tree]
  );

  const rootFiles = useMemo(
    () => vault.tree.filter((n) => n.kind === 'file'),
    [vault.tree]
  );

  const recentNotes = useMemo(() => {
    return vault.notePaths
      .map((path) => ({
        path,
        title: getNoteBaseName(path),
        folder: getParentFolderPath(path),
        lastModified: vault.notesByPath[path]?.lastModified || 0,
        tags: vault.notesByPath[path]?.tags || [],
      }))
      .sort((a, b) => b.lastModified - a.lastModified || a.path.localeCompare(b.path))
      .slice(0, 12);
  }, [vault.notePaths, vault.notesByPath]);

  const renderNoteRow = (path: string, name: string, showFolderSubtitle = false) => {
    const selected = vault.activeNotePath === path;
    const isBase = path.toLowerCase().endsWith('.base');
    const folder = showFolderSubtitle ? getParentFolderPath(path) || 'Vault root' : null;
    const isDirty = Boolean(
      isBase ? vault.baseFilesByPath[path]?.dirty : vault.notesByPath[path]?.dirty
    );

    return (
      <div
        key={path}
        className={`folio-vault-action group flex min-h-8 w-full items-center gap-1 rounded-lg pr-1 text-[13px] ${
          selected
            ? 'bg-[var(--folio-tint)] text-[var(--folio-ink)]'
            : 'text-neutral-700 hover:bg-neutral-200/60 dark:text-neutral-300 dark:hover:bg-neutral-800'
        }`}
      >
        <button
          type="button"
          aria-current={selected ? 'page' : undefined}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey) {
              e.preventDefault();
              openNoteInNewTab(path);
              return;
            }
            openNote(path);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              openNoteInNewTab(path);
            }
          }}
          title={`${path} · Ctrl+Click or middle-click to open in new tab`}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left"
        >
          {isBase ? (
            <Database aria-hidden="true" className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <FileText aria-hidden="true" className="size-3.5 shrink-0 opacity-65" />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className={`truncate ${selected ? 'font-semibold' : ''}`}>{name}</span>
              {isBase && (
                <span className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.2 font-mono text-[9px] font-medium text-emerald-700 dark:text-emerald-300">
                  base
                </span>
              )}
            </span>
            {folder && (
              <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                {folder}
              </span>
            )}
          </span>
        </button>

        {isDirty && (
          <span
            title="Unsaved changes"
            className="size-1.5 shrink-0 rounded-full bg-amber-600 group-hover:hidden dark:bg-amber-400"
          >
            <span className="sr-only">Unsaved changes</span>
          </span>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openNoteInNewTab(path);
          }}
          className="grid size-6 shrink-0 place-items-center rounded-md text-neutral-500 hover:bg-neutral-300/70 hover:text-neutral-900 md:hidden md:group-hover:grid md:group-focus-within:grid dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
          title={`Open "${name}" in new tab`}
          aria-label={`Open ${name} in new tab`}
        >
          <SquarePlus aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    );
  };

  const renderTreeNode = (node: ObsidianVaultNode) => {
    if (node.kind === 'file') {
      const displayName = node.name.toLowerCase().endsWith('.base')
        ? node.name.replace(/\.base$/i, '')
        : getNoteBaseName(node.name);
      return renderNoteRow(node.path, displayName, false);
    }

    const isExpanded = Boolean(expandedFolders[node.path]);
    const noteCount = countNotesInNode(node);

    return (
      <div key={node.path}>
        <div className="folio-vault-folder group flex items-center gap-0.5 rounded-lg pr-1 hover:bg-neutral-200/60 dark:hover:bg-neutral-800">
          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={() =>
              setExpandedFolders((prev) => ({ ...prev, [node.path]: !isExpanded }))
            }
            title={node.path}
            className="folio-vault-action flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[13px] font-medium text-neutral-800 dark:text-neutral-200"
          >
            <ChevronRight
              aria-hidden="true"
              className={`size-3.5 shrink-0 text-neutral-500 transition-transform motion-reduce:transition-none ${
                isExpanded ? 'rotate-90' : ''
              }`}
            />
            {isExpanded ? (
              <FolderOpen
                aria-hidden="true"
                className="size-4 shrink-0 text-[var(--folio-muted)]"
              />
            ) : (
              <Folder
                aria-hidden="true"
                className="size-4 shrink-0 text-[var(--folio-muted)]"
              />
            )}
            <span className="truncate">{node.name}</span>
          </button>

          {/* Note count badge (fades out on hover when quick-add actions appear) */}
          <span className="mr-1 font-mono text-[11px] tabular-nums text-neutral-400 group-hover:hidden dark:text-neutral-500">
            {noteCount}
          </span>

          <div className="flex shrink-0 items-center gap-0.5 md:hidden md:group-hover:flex md:group-focus-within:flex">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startCreate('note', node.path);
              }}
              className="folio-vault-action grid size-6 shrink-0 place-items-center rounded-md text-neutral-600 hover:bg-neutral-300/70 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-700"
              title={`New file inside ${node.name}`}
              aria-label={`New file inside ${node.name}`}
            >
              <FilePlus2 aria-hidden="true" className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startCreate('folder', node.path);
              }}
              className="folio-vault-action grid size-6 shrink-0 place-items-center rounded-md text-neutral-600 hover:bg-neutral-300/70 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-700"
              title={`New subfolder inside ${node.name}`}
              aria-label={`New subfolder inside ${node.name}`}
            >
              <FolderPlus aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {isExpanded && (
            <VaultFolderContents key={node.path}>
              {node.children?.length ? (
                node.children.map((child) => renderTreeNode(child))
              ) : (
                <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-neutral-500 dark:text-neutral-400">
                  <span>Empty folder</span>
                  <button
                    type="button"
                    onClick={() => startCreate('note', node.path)}
                    className="font-medium text-[var(--folio-ink)] hover:underline"
                  >
                    + New file
                  </button>
                </div>
              )}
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
      {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
      multiple
      onChange={handleFallbackFolderChange}
      className="hidden"
    />
  );

  // ============================================================================
  // DISCONNECTED OR RECONNECT-PERMISSION ZERO STATE (MULTI-VAULT AWARE)
  // ============================================================================
  if (vault.mode === 'disconnected' || vault.mode === 'needs-permission') {
    const isReconnect = vault.mode === 'needs-permission' && Boolean(vault.vaultName);

    return (
      <div className="vault-welcome">
        {hiddenFallbackInput}
        <section className="vault-welcome-card">
          <div className="vault-welcome-art" aria-hidden="true" />
          <div className="vault-welcome-body">
            <div className="vault-book-icon" aria-hidden="true">
              <BookOpen size={24} strokeWidth={1.6} />
            </div>
            <h1 className="folio-editorial-title">
              {isReconnect ? `Reconnect “${vault.vaultName}”` : 'Your Obsidian vaults'}
            </h1>
            <p className="vault-intro">
              {isReconnect
                ? 'Allow folder access to continue reading and creating notes in this vault, or switch to another saved vault.'
                : vault.capabilities.canUseLiveFS
                  ? 'Connect one or more local Obsidian vault folders to browse their structure, edit Markdown notes, and create new files directly on disk.'
                  : 'Import one or more vault folders to browse structure, create notes, and export your Markdown files.'}
            </p>

            {vault.error && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50/80 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
              >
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

            {/* Saved / Connected Vaults List */}
            {vault.vaults.length > 0 && (
              <div className="mt-5 space-y-2 rounded-xl border border-[var(--folio-line)] bg-[var(--folio-paper)] p-3">
                <div className="flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--folio-muted)]">
                  <span>Saved Vaults ({vault.vaults.length})</span>
                </div>
                <div className="space-y-1.5">
                  {vault.vaults.map((v) => {
                    const isCurrent = v.id === vault.activeVaultId;
                    const needsAccess = v.mode === 'needs-permission';
                    return (
                      <div
                        key={v.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                          isCurrent
                            ? 'border-[var(--folio-action)]/40 bg-[var(--folio-tint)]/55'
                            : 'border-[var(--folio-line)] bg-[var(--folio-panel)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`size-2 shrink-0 rounded-full ${
                                needsAccess
                                  ? 'bg-amber-500'
                                  : v.mode === 'live-fs'
                                    ? 'bg-emerald-500'
                                    : 'bg-blue-500'
                              }`}
                            />
                            <span className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-100">
                              {v.name}
                            </span>
                          </div>
                          <p className="mt-0.5 pl-4 text-[11px] text-neutral-500 dark:text-neutral-400">
                            {needsAccess
                              ? 'Permission needed to access disk'
                              : `${v.noteCount} notes · ${v.folderCount} folders`}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {needsAccess ? (
                            <button
                              type="button"
                              onClick={() => void vault.reconnectSavedVault(v.id)}
                              disabled={vault.isScanning}
                              className="rounded-md folio-primary px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                            >
                              Reconnect
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void vault.switchVault(v.id)}
                              className="rounded-md border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                            >
                              Open
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void vault.disconnectVault(v.id)}
                            className="rounded-md p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-red-600 dark:hover:bg-neutral-800 dark:hover:text-red-400"
                            title={`Forget ${v.name}`}
                            aria-label={`Forget ${v.name}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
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
                    <Plus className="h-3.5 w-3.5" />
                    <span>Connect another vault</span>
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
                        <span>Connect vault</span>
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
                      {IS_ARTIFACT
                        ? 'Edits to imported notes are saved by export. If connecting is blocked in this preview, connect your vault in the full app.'
                        : 'Edits to imported notes are saved by export. Open a separate tab to connect directly to disk.'}
                    </span>
                    <a
                      href={IS_ARTIFACT ? `${FULL_APP_URL}?view=obsidian` : window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
                    >
                      <span>{IS_ARTIFACT ? 'Open the full app' : 'Open in New Tab'}</span>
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
  // CONNECTED MULTI-PANE OBSIDIAN VAULT WORKSPACE
  // ============================================================================
  const isLive = vault.mode === 'live-fs';
  const showMobileFiles = mobileFilesOpen;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {hiddenFallbackInput}
      {vault.error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
        >
          <span>{vault.error}</span>
          <button
            type="button"
            onClick={vault.clearError}
            className="shrink-0 font-medium underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* LEFT EXPLORER PANE */}
        <aside
          aria-label="Vault files"
          data-mobile-active={showMobileFiles}
          style={{ ['--explorer-w' as string]: `${explorerWidth}px` }}
          className={`folio-vault-files ${
            showMobileFiles ? 'flex' : 'hidden'
          } min-h-0 flex-1 flex-col border-[var(--folio-line)] bg-[var(--folio-paper)] md:flex md:w-[var(--explorer-w)] md:flex-none md:border-r`}
        >
          {activeNote && (
            <button
              type="button"
              onClick={() => setMobileFilesOpen(false)}
              className="folio-vault-action flex items-center gap-2 border-b border-[var(--folio-line)] px-4 py-3 text-left text-sm font-medium text-[var(--folio-ink)] md:hidden"
            >
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">Back to {activeNote.title}</span>
            </button>
          )}

          {/* Multi-Vault Switcher Header */}
          <div ref={vaultSwitcherRef} className="relative border-b border-[var(--folio-line)] px-3 pb-2.5 pt-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowVaultSwitcher((v) => !v)}
                aria-expanded={showVaultSwitcher}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-left transition-colors hover:border-neutral-400 dark:hover:border-neutral-600"
                title="Switch or connect Obsidian vaults"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-[var(--folio-tint)] text-[var(--folio-ink)]">
                  <BookOpen aria-hidden="true" className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {vault.vaultName || 'Obsidian vault'}
                    </span>
                    <span
                      className={`size-1.5 shrink-0 rounded-full ${
                        isLive ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                      title={isLive ? 'Live disk sync' : 'Imported copy'}
                    />
                  </span>
                  <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                    {isLive ? 'Local disk' : 'Imported copy'} · {vault.notePaths.length} notes
                    {vault.vaults.length > 1 ? ` · ${vault.vaults.length} vaults` : ''}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`size-4 shrink-0 text-neutral-400 transition-transform ${
                    showVaultSwitcher ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (activeNote) {
                    setShowNoteGraphOverlay((v) => !v);
                  } else {
                    setVaultHomeView('graph');
                  }
                }}
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-500 transition-colors hover:text-blue-600 dark:text-neutral-400 dark:hover:text-blue-400"
                title="Open Graph View"
                aria-label="Open Graph View"
              >
                <Network className="h-3.5 w-3.5" />
              </button>

              {isLive && (
                <button
                  type="button"
                  onClick={() => void vault.refreshVaultFromDisk()}
                  disabled={vault.isScanning}
                  className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-500 transition-colors hover:text-neutral-900 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-neutral-100"
                  title="Refresh vault from disk"
                  aria-label="Refresh vault from disk"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${vault.isScanning ? 'animate-spin' : ''}`}
                  />
                </button>
              )}

              <button
                type="button"
                onClick={() => void vault.disconnectVault()}
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:text-neutral-400 dark:hover:border-red-900 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                title={`Remove "${vault.vaultName || 'Obsidian vault'}" from Folio`}
                aria-label="Remove connected vault"
              >
                <Unplug className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Quick Vault Strip when 2+ vaults are connected */}
            {vault.vaults.length > 1 && (
              <div className="mt-2 flex items-center gap-1 overflow-x-auto pb-0.5">
                {vault.vaults.map((v) => {
                  const isActive = v.id === vault.activeVaultId;
                  return (
                    <div
                      key={v.id}
                      className={`group inline-flex max-w-[9.5rem] shrink-0 items-center gap-1 rounded-md pl-2 pr-1 py-1 text-[11px] font-medium transition-colors ${
                        isActive
                          ? 'bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                          : 'text-neutral-600 hover:bg-neutral-200/60 dark:text-neutral-400 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void vault.switchVault(v.id)}
                        title={`${v.name} (${v.noteCount} notes)`}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span
                          className={`size-1.5 shrink-0 rounded-full ${
                            v.mode === 'needs-permission'
                              ? 'bg-amber-500'
                              : v.mode === 'live-fs'
                                ? 'bg-emerald-500'
                                : 'bg-blue-500'
                          }`}
                        />
                        <span className="truncate">{v.name}</span>
                        {v.dirtyCount > 0 && (
                          <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400">
                            •
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void vault.disconnectVault(v.id);
                        }}
                        className="grid size-4 shrink-0 place-items-center rounded text-neutral-400 opacity-60 hover:bg-red-100 hover:text-red-600 hover:opacity-100 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                        title={`Remove "${v.name}"`}
                        aria-label={`Remove ${v.name}`}
                      >
                        <X className="size-2.5" />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    if (vault.capabilities.canUseLiveFS) {
                      void vault.connectLiveVault();
                    } else {
                      triggerFallbackPicker();
                    }
                  }}
                  className="grid size-6 shrink-0 place-items-center rounded-md border border-dashed border-[var(--folio-line)] text-neutral-500 hover:border-neutral-400 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                  title="Connect another vault"
                  aria-label="Connect another vault"
                >
                  <Plus className="size-3" />
                </button>
              </div>
            )}

            {/* Multi-Vault Switcher Dropdown */}
            <AnimatePresence>
              {showVaultSwitcher && (
                <motion.div
                  initial={{ opacity: 0, y: 4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  transition={{ duration: 0.14 }}
                  className="absolute left-3 right-3 top-full z-40 mt-1 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                >
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Connected Vaults ({vault.vaults.length})
                  </div>
                  <div className="max-h-48 space-y-0.5 overflow-y-auto">
                    {vault.vaults.map((v) => {
                      const isActive = v.id === vault.activeVaultId;
                      return (
                        <div
                          key={v.id}
                          className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 ${
                            isActive
                              ? 'bg-[var(--folio-tint)]/75 text-[var(--folio-ink)]'
                              : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setShowVaultSwitcher(false);
                              void vault.switchVault(v.id);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span
                              className={`size-2 shrink-0 rounded-full ${
                                v.mode === 'needs-permission'
                                  ? 'bg-amber-500'
                                  : v.mode === 'live-fs'
                                    ? 'bg-emerald-500'
                                    : 'bg-blue-500'
                              }`}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">
                                {v.name}
                              </span>
                              <span className="block truncate text-[10px] text-neutral-500 dark:text-neutral-400">
                                {v.mode === 'needs-permission'
                                  ? 'Needs permission'
                                  : `${v.noteCount} notes · ${v.folderCount} folders`}
                              </span>
                            </span>
                            {isActive && (
                              <Check className="size-3.5 shrink-0 text-[var(--folio-ink)]" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowVaultSwitcher(false);
                              void vault.disconnectVault(v.id);
                            }}
                            className="rounded p-1 text-neutral-400 opacity-70 hover:bg-red-50 hover:text-red-600 hover:opacity-100 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            title={`Disconnect "${v.name}"`}
                            aria-label={`Disconnect ${v.name}`}
                          >
                            <Unplug className="size-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="my-1.5 border-t border-neutral-100 dark:border-neutral-800" />

                  {vault.capabilities.canUseLiveFS && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowVaultSwitcher(false);
                        void vault.connectLiveVault();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-neutral-800 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-800"
                    >
                      <Plus className="h-3.5 w-3.5 text-[var(--folio-ink)]" />
                      <span>Connect another vault</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowVaultSwitcher(false);
                      triggerFallbackPicker();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <HardDrive className="h-3.5 w-3.5 text-neutral-500" />
                    <span>
                      {vault.capabilities.canUseLiveFS
                        ? 'Import another folder copy'
                        : 'Import another vault'}
                    </span>
                  </button>

                  <button
                type="button"
                onClick={() => {
                  if (activeNote) {
                    setShowNoteGraphOverlay((v) => !v);
                  } else {
                    setVaultHomeView('graph');
                  }
                }}
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-500 transition-colors hover:text-blue-600 dark:text-neutral-400 dark:hover:text-blue-400"
                title="Open Graph View"
                aria-label="Open Graph View"
              >
                <Network className="h-3.5 w-3.5" />
              </button>

              {isLive && (
                    <button
                      type="button"
                      onClick={() => {
                        vault.toggleAutoSave();
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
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

                  <div className="my-1.5 border-t border-neutral-100 dark:border-neutral-800" />

                  <button
                    type="button"
                    onClick={() => {
                      setShowVaultSwitcher(false);
                      void vault.disconnectVault();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                    <span className="truncate">
                      Remove &ldquo;{vault.vaultName || 'Vault'}&rdquo;
                    </span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Primary Create Actions & Search */}
          <div className="space-y-2 border-b border-[var(--folio-line)] px-3 py-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  startCreate(
                    'note',
                    vault.activeNotePath
                      ? getParentFolderPath(vault.activeNotePath)
                      : ''
                  )
                }
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg folio-primary px-2.5 py-1.5 text-xs font-medium text-white transition-colors"
                title="Create new Markdown file (Alt+N)"
              >
                <FilePlus2 className="size-3.5 shrink-0" />
                <span>New File</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  startCreate(
                    'folder',
                    vault.activeNotePath
                      ? getParentFolderPath(vault.activeNotePath)
                      : ''
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                title="Create new folder"
              >
                <FolderPlus className="size-3.5 shrink-0" />
                <span>Folder</span>
              </button>
              <button
                type="button"
                onClick={() => vault.deselectNote()}
                className={`grid size-7 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] transition-colors ${
                  !activeNote
                    ? 'bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                    : 'bg-[var(--folio-panel)] text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                }`}
                title="Vault structure overview"
                aria-label="Vault structure overview"
              >
                <Home className="size-3.5" />
              </button>
            </div>

            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-500"
              />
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
                  if (
                    e.key === 'Enter' &&
                    query === searchQuery.trim().toLowerCase() &&
                    searchResults[0]
                  ) {
                    e.preventDefault();
                    openNote(searchResults[0].path);
                  }
                }}
                placeholder="Find a note or #tag…"
                className="w-full rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] py-1.5 pl-8 pr-2 text-xs text-neutral-900 placeholder:text-neutral-500 dark:text-neutral-100 dark:placeholder:text-neutral-400"
              />
            </div>

            {(tagFilter || matchingSearchTags.length > 0) && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {tagFilter && (
                  <button
                    type="button"
                    onClick={() => setTagFilter('')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      getTaskTagColorTheme(tagFilter, customTagColors).filterActiveClass
                    }`}
                    title={`Clear #${tagFilter} filter`}
                  >
                    <span>#{tagFilter}</span>
                    <X className="size-3" />
                  </button>
                )}
                {matchingSearchTags.map((tag) => {
                  const theme = getTaskTagColorTheme(tag, customTagColors);
                  const count = vault.tagCounts[tag] || 0;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setTagFilter(tag);
                        setSearchQuery('');
                      }}
                      className={`inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${theme.filterInactiveClass}`}
                      title={`Filter notes by #${tag}`}
                    >
                      <span className="truncate">#{tag}</span>
                      {count > 0 && (
                        <span className="font-mono text-[10px] opacity-75 tabular-nums">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky New File / New Folder Creator with Folder Selector */}
          <AnimatePresence initial={false}>
            {creatingKind && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16 }}
                onSubmit={submitCreate}
                className="overflow-hidden border-b border-[var(--folio-line)] bg-[var(--folio-panel)] px-3 py-2.5"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-md bg-neutral-100 p-0.5 text-[11px] dark:bg-neutral-800">
                    <button
                      type="button"
                      onClick={() => setCreatingKind('note')}
                      className={`rounded px-2 py-0.5 font-medium transition-colors ${
                        creatingKind === 'note'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      File (.md)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatingKind('base')}
                      className={`rounded px-2 py-0.5 font-medium transition-colors ${
                        creatingKind === 'base'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      Base (.base)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatingKind('folder')}
                      className={`rounded px-2 py-0.5 font-medium transition-colors ${
                        creatingKind === 'folder'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      Folder
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreatingKind(null)}
                    className="rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                    aria-label="Cancel creation"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="block">
                    <span className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Location
                    </span>
                    <select
                      value={creatingTargetFolder}
                      onChange={(e) => setCreatingTargetFolder(e.target.value)}
                      aria-label="Target folder"
                      className="w-full rounded-md border border-[var(--folio-line)] bg-[var(--folio-paper)] px-2 py-1 text-xs text-neutral-800 dark:text-neutral-200"
                    >
                      <option value="">/ (Vault root)</option>
                      {vault.folderPaths.map((fp) => (
                        <option key={fp} value={fp}>
                          /{fp}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <input
                      ref={createInputRef}
                      type="text"
                      value={creatingName}
                      onChange={(e) => setCreatingName(e.target.value)}
                      placeholder={
                        creatingKind === 'note'
                          ? 'Note title or folder/note...'
                          : creatingKind === 'base'
                          ? 'Database name (e.g. Tasks)...'
                          : 'Folder name or path...'
                      }
                      className="min-w-0 flex-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-paper)] px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-[var(--folio-action)] dark:text-neutral-100"
                    />
                    <button
                      type="submit"
                      disabled={!creatingName.trim()}
                      className="rounded-md folio-primary px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-40"
                    >
                      Create
                    </button>
                  </div>

                  {createPreviewPath && (
                    <p className="truncate font-mono text-[10px] text-neutral-500 dark:text-neutral-400">
                      → {createPreviewPath}
                    </p>
                  )}
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Explorer Structure Header */}
          <div className="flex items-center justify-between gap-2 px-3 pb-1.5 pt-2.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                {hasFilters ? 'Results' : 'Vault Structure'}
              </h3>
              {!hasFilters && (
                <span className="font-mono text-[11px] tabular-nums text-neutral-400">
                  {vault.folderPaths.length}F · {vault.notePaths.length}N
                </span>
              )}
            </div>

            {hasFilters ? (
              <span
                role="status"
                className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400"
              >
                {searchResults.length}{' '}
                {searchResults.length === 1 ? 'note' : 'notes'}
              </span>
            ) : (
              vault.folderPaths.length > 0 && (
                <button
                  type="button"
                  onClick={toggleExpandAllFolders}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-500 hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                  title={allFoldersExpanded ? 'Collapse all folders' : 'Expand all folders'}
                >
                  {allFoldersExpanded ? (
                    <>
                      <ChevronsDownUp className="size-3" />
                      <span>Collapse</span>
                    </>
                  ) : (
                    <>
                      <ChevronsUpDown className="size-3" />
                      <span>Expand</span>
                    </>
                  )}
                </button>
              )
            )}
          </div>

          {/* Scrollable Tree / Search Results */}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <div
              key={hasFilters ? 'results' : 'tree'}
              className="folio-vault-file-view"
            >
              {hasFilters ? (
                searchResults.length ? (
                  <div className="space-y-0.5">
                    {searchResults.map(({ path, name }) =>
                      renderNoteRow(path, name, true)
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 px-2 py-4 text-sm text-neutral-600 dark:text-neutral-400">
                    <p>No matching notes.</p>
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="rounded text-xs font-medium text-[var(--folio-ink)] hover:underline"
                    >
                      Clear filters
                    </button>
                  </div>
                )
              ) : vault.tree.length ? (
                <div className="space-y-0.5">
                  {vault.tree.map((node) => renderTreeNode(node))}
                </div>
              ) : (
                <div className="space-y-2.5 rounded-lg border border-dashed border-[var(--folio-line)] px-3 py-5 text-center text-xs text-neutral-600 dark:text-neutral-400">
                  <p>No Markdown files in this vault yet.</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => startCreate('note', '')}
                      className="inline-flex items-center gap-1 rounded-md folio-primary px-2.5 py-1.5 text-xs font-medium text-white"
                    >
                      <FilePlus2 className="size-3.5" />
                      <span>Create first note</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startCreate('folder', '')}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200"
                    >
                      <FolderPlus className="size-3.5" />
                      <span>New folder</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* DRAGGABLE RESIZER ON DESKTOP */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize vault explorer"
          data-resizing={isResizingExplorer}
          onMouseDown={() => setIsResizingExplorer(true)}
          className="folio-vault-resizer hidden md:block"
        />

        {/* MAIN NOTE EDITOR / VAULT OVERVIEW */}
        <section
          aria-label="Note editor"
          data-mobile-active={!showMobileFiles}
          className={`folio-vault-editor ${
            showMobileFiles ? 'hidden' : 'flex'
          } min-h-0 min-w-0 flex-1 flex-col bg-white md:flex dark:bg-[#191918]`}
        >
          {/* Open Note Tabs Bar */}
          {vault.openTabs.length > 0 && (
            <div
              role="tablist"
              aria-label="Open Obsidian note tabs"
              className="flex items-center gap-1 overflow-x-auto border-b border-[var(--folio-line)] bg-[var(--folio-paper)] px-2.5 py-1.5"
            >
              {vault.openTabs.map((tab) => {
                const meta = vault.getTabNoteMeta(tab);
                const isActiveTab = vault.activeTabId === tab.id;
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    aria-selected={isActiveTab}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        vault.closeTab(tab.id);
                      }
                    }}
                    className={`group flex max-w-[14rem] shrink-0 items-center gap-1 rounded-lg border pl-2 pr-1 py-1 text-xs transition-colors ${
                      isActiveTab
                        ? 'border-[var(--folio-line)] bg-white font-medium text-neutral-900 shadow-2xs dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-100'
                        : 'border-transparent text-neutral-600 hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void vault.activateTab(tab.id)}
                      title={`${meta.vaultName} / ${tab.path}`}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {tab.path.toLowerCase().endsWith('.base') ? (
                        <Database aria-hidden="true" className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <FileText aria-hidden="true" className="size-3 shrink-0 opacity-65" />
                      )}
                      <span className="truncate">{meta.title}</span>
                      {vault.vaults.length > 1 && (
                        <span className="hidden max-w-[4.5rem] truncate rounded bg-neutral-100 px-1 py-0.2 text-[10px] font-normal text-neutral-500 sm:inline dark:bg-neutral-800 dark:text-neutral-400">
                          {meta.vaultName}
                        </span>
                      )}
                      {meta.dirty && (
                        <span
                          title="Unsaved changes"
                          className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        vault.closeTab(tab.id);
                      }}
                      className="grid size-4 shrink-0 place-items-center rounded text-neutral-400 opacity-75 hover:bg-neutral-200 hover:text-neutral-900 hover:opacity-100 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
                      title={`Close ${meta.title}`}
                      aria-label={`Close ${meta.title}`}
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() =>
                  startCreate(
                    'note',
                    vault.activeNotePath ? getParentFolderPath(vault.activeNotePath) : ''
                  )
                }
                className="grid size-6 shrink-0 place-items-center rounded-md text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                title="Create new file in a new tab (Alt+N)"
                aria-label="New file tab"
              >
                <Plus className="size-3.5" />
              </button>
            </div>
          )}

          {vault.activeBase ? (
            /* OBSIDIAN .BASE DATABASE VIEWER */
            <div className="flex-1 overflow-y-auto px-6 py-7 lg:px-10">
              <div className={`${fullWidth ? 'max-w-none' : 'mx-auto max-w-5xl'} space-y-6`}>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--folio-line)] pb-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                      <button
                        type="button"
                        onClick={() => setMobileFilesOpen(true)}
                        className="folio-vault-action inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-medium text-[var(--folio-ink)] hover:bg-[var(--folio-tint)] md:hidden"
                      >
                        <ArrowLeft aria-hidden="true" className="size-3.5" />
                        Files
                      </button>
                      <button
                        type="button"
                        onClick={() => vault.deselectNote()}
                        className="inline-flex items-center gap-1 rounded hover:text-neutral-900 dark:hover:text-neutral-100"
                      >
                        <Home className="size-3" />
                        <span>{vault.vaultName || 'Vault'}</span>
                      </button>
                      <span>/</span>
                      <span className="font-mono">{vault.activeBase.path}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <Database className="size-5 text-emerald-600 dark:text-emerald-400" />
                      <h1 className="font-display text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                        {vault.activeBase.title}
                      </h1>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        .base
                      </span>
                    </div>
                  </div>
                </div>

                <ObsidianDatabaseView
                  vault={vault}
                  baseRecord={vault.activeBase}
                  customTagColors={customTagColors}
                  onOpenNote={openNote}
                  onOpenNoteInNewTab={openNoteInNewTab}
                  onSelectTag={(t) => {
                    setTagFilter(t);
                    setMobileFilesOpen(true);
                  }}
                />
              </div>
            </div>
          ) : !activeNote ? (
            /* VAULT STRUCTURE OVERVIEW & DATABASE */
            <div className="flex-1 overflow-y-auto px-6 py-8 lg:px-10">
              <div className="mx-auto max-w-5xl space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--folio-line)] pb-6">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                      <button
                        type="button"
                        onClick={() => setMobileFilesOpen(true)}
                        className="folio-vault-action mr-1 inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-medium text-[var(--folio-ink)] hover:bg-[var(--folio-tint)] md:hidden"
                      >
                        <ArrowLeft aria-hidden="true" className="size-3.5" />
                        Files
                      </button>
                      <span>{isLive ? 'Local Disk Vault' : 'Imported Vault Copy'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {vault.folderPaths.length} folders · {vault.notePaths.length} notes ·{' '}
                        {vault.basePaths.length} bases · {vault.allTags.length} tags
                      </span>
                    </div>
                    <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50 sm:text-3xl">
                      {vault.vaultName || 'Obsidian Vault'}
                    </h1>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startCreate('note', '')}
                      className="inline-flex items-center gap-1.5 rounded-lg folio-primary px-3.5 py-2 text-xs font-medium text-white"
                    >
                      <FilePlus2 className="size-3.5" />
                      <span>New File</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startCreate('base', '')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100/70 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                    >
                      <Database className="size-3.5" />
                      <span>New Database</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => startCreate('folder', '')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <FolderPlus className="size-3.5" />
                      <span>New Folder</span>
                    </button>
                    {vault.capabilities.canUseLiveFS && (
                      <button
                        type="button"
                        onClick={() => void vault.connectLiveVault()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:bg-neutral-800"
                      >
                        <Plus className="size-3.5" />
                        <span>Connect Vault</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void vault.disconnectVault()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200/80 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-[#20201E] dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <Unplug className="size-3.5" />
                      <span>Remove Vault</span>
                    </button>
                  </div>
                </div>

                {/* Overview / Database / Graph View Switcher */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setVaultHomeView('overview')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        vaultHomeView === 'overview'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                      }`}
                    >
                      <Home className="size-3.5" />
                      <span>Overview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVaultHomeView('database')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        vaultHomeView === 'database'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                      }`}
                    >
                      <Table2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Notes Database</span>
                      <span className="rounded bg-neutral-100 px-1.5 py-0.2 font-mono text-[10px] tabular-nums text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                        {vault.notePaths.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setVaultHomeView('graph')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        vaultHomeView === 'graph'
                          ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                          : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                      }`}
                    >
                      <Network className="size-3.5 text-blue-600 dark:text-blue-400" />
                      <span>Graph View</span>
                    </button>
                  </div>
                </div>

                {vaultHomeView === 'database' ? (
                  <ObsidianDatabaseView
                    vault={vault}
                    customTagColors={customTagColors}
                    onOpenNote={openNote}
                    onOpenNoteInNewTab={openNoteInNewTab}
                    onSelectTag={(t) => {
                      setTagFilter(t);
                      setMobileFilesOpen(true);
                    }}
                  />
                ) : vaultHomeView === 'graph' ? (
                  <ObsidianGraphView
                    vault={vault}
                    customTagColors={customTagColors}
                    initialScope="global"
                    onOpenNote={openNote}
                    onOpenNoteInNewTab={openNoteInNewTab}
                  />
                ) : (
                  <div className="space-y-8">
                    {/* Obsidian Bases (.base) Databases */}
                    {vault.basePaths.length > 0 && (
                      <section className="space-y-3">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          Databases (.base) ({vault.basePaths.length})
                        </h2>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {vault.basePaths.map((bp) => {
                            const baseRec = vault.baseFilesByPath[bp];
                            const title =
                              baseRec?.title ||
                              bp.split('/').pop()?.replace(/\.base$/i, '') ||
                              bp;
                            const folder = getParentFolderPath(bp) || 'Vault root';
                            return (
                              <div
                                key={bp}
                                className="group flex items-center justify-between gap-2 rounded-xl border border-[var(--folio-line)] bg-[var(--folio-paper)] p-3.5 transition-colors hover:border-emerald-500/50"
                              >
                                <button
                                  type="button"
                                  onClick={() => openNote(bp)}
                                  onAuxClick={(e) => {
                                    if (e.button === 1) {
                                      e.preventDefault();
                                      openNoteInNewTab(bp);
                                    }
                                  }}
                                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                >
                                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                    <Database className="size-4" />
                                  </span>
                                  <span className="min-w-0">
                                    <span className="block truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                                      {title}
                                    </span>
                                    <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                                      {folder} · .base database
                                    </span>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openNoteInNewTab(bp)}
                                  className="rounded-md p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-900 md:opacity-0 md:group-hover:opacity-100 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                                  title={`Open "${title}" in new tab`}
                                >
                                  <SquarePlus className="size-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}

                {/* Top-Level Folders Structure Grid */}
                {topLevelFolders.length > 0 && (
                  <section className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        Folders ({topLevelFolders.length})
                      </h2>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {topLevelFolders.map((folder) => {
                        const notesInside = countNotesInNode(folder);
                        const subfoldersInside = (folder.children || []).filter(
                          (c) => c.kind === 'folder'
                        ).length;
                        const firstNoteInFolder = (function findFirst(
                          n: ObsidianVaultNode
                        ): string | null {
                          if (n.kind === 'file') return n.path;
                          for (const c of n.children || []) {
                            const found = findFirst(c);
                            if (found) return found;
                          }
                          return null;
                        })(folder);

                        return (
                          <div
                            key={folder.path}
                            className="group flex flex-col justify-between rounded-xl border border-[var(--folio-line)] bg-[var(--folio-paper)] p-3.5 transition-colors hover:border-[var(--folio-action)]/45"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  expandFolderChain(folder.path);
                                  setMobileFilesOpen(true);
                                  if (firstNoteInFolder) {
                                    void vault.selectNote(firstNoteInFolder);
                                  }
                                }}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--folio-tint)] text-[var(--folio-ink)]">
                                  <Folder className="size-4" />
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                                    {folder.name}
                                  </span>
                                  <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                                    {notesInside} {notesInside === 1 ? 'note' : 'notes'}
                                    {subfoldersInside > 0
                                      ? ` · ${subfoldersInside} subfolder${subfoldersInside === 1 ? '' : 's'}`
                                      : ''}
                                  </span>
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => startCreate('note', folder.path)}
                                className="rounded-md p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                                title={`New file in ${folder.name}`}
                                aria-label={`New file in ${folder.name}`}
                              >
                                <FilePlus2 className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Vault Tags Structure */}
                {combinedVaultTags.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Tags ({combinedVaultTags.length})
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {combinedVaultTags.map((tag) => {
                        const tTheme = getTaskTagColorTheme(tag, customTagColors);
                        const count = vault.tagCounts[tag] || 0;
                        const isActive = tagFilter.toLowerCase() === tag.toLowerCase();
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => {
                              setTagFilter(isActive ? '' : tag);
                              setMobileFilesOpen(true);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                              isActive ? tTheme.filterActiveClass : tTheme.filterInactiveClass
                            }`}
                          >
                            <span>#{tag}</span>
                            <span className="font-mono text-[11px] opacity-75 tabular-nums">
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Root Files & Recent Notes */}
                {(rootFiles.length > 0 || recentNotes.length > 0) && (
                  <section className="space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      {rootFiles.length > 0 ? 'Notes' : 'Recent Notes'}
                    </h2>
                    <div className="divide-y divide-[var(--folio-line)] rounded-xl border border-[var(--folio-line)] bg-[var(--folio-panel)]">
                      {recentNotes.map((n) => (
                        <div
                          key={n.path}
                          className="group flex items-center justify-between gap-2 px-4 py-2.5 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey) {
                                e.preventDefault();
                                openNoteInNewTab(n.path);
                                return;
                              }
                              openNote(n.path);
                            }}
                            onAuxClick={(e) => {
                              if (e.button === 1) {
                                e.preventDefault();
                                openNoteInNewTab(n.path);
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <FileText className="size-4 shrink-0 text-neutral-400" />
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-medium text-neutral-900 dark:text-neutral-100">
                                {n.title}
                              </span>
                              <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                                {n.folder || 'Vault root'}
                              </span>
                            </span>
                          </button>
                          <div className="flex shrink-0 items-center gap-2">
                            {n.lastModified > 0 && (
                              <span className="font-mono text-[11px] text-neutral-400">
                                {formatShortTimestamp(n.lastModified)}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => openNoteInNewTab(n.path)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-paper)] px-2 py-1 text-[11px] font-medium text-neutral-600 hover:bg-neutral-200/70 hover:text-neutral-900 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 dark:text-neutral-300 dark:hover:bg-neutral-700"
                              title={`Open "${n.title}" in new tab`}
                            >
                              <SquarePlus className="size-3" />
                              <span>New tab</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {vault.notePaths.length === 0 && vault.basePaths.length === 0 && (
                  <div className="rounded-xl border border-dashed border-[var(--folio-line)] p-8 text-center">
                    <FileText className="mx-auto size-8 text-neutral-300 dark:text-neutral-700" />
                    <h2 className="mt-3 font-display text-base font-semibold text-neutral-900 dark:text-neutral-100">
                      {vault.isLoadingNote
                        ? 'Loading vault…'
                        : 'This vault has no Markdown notes yet'}
                    </h2>
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                      Create your first Markdown file or organize with folders.
                    </p>
                  </div>
                )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Note Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-neutral-200/80 px-4 py-2.5 dark:border-neutral-800 lg:px-6">
                {/* Clickable Breadcrumb */}
                <div className="flex min-w-0 items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                  <button
                    type="button"
                    onClick={() => setMobileFilesOpen(true)}
                    className="folio-vault-action mr-1 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-medium text-[var(--folio-ink)] hover:bg-[var(--folio-tint)] md:hidden"
                  >
                    <ArrowLeft aria-hidden="true" className="size-3.5" />
                    Files
                  </button>
                  <button
                    type="button"
                    onClick={() => vault.deselectNote()}
                    className="truncate rounded px-1 py-0.5 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                    title="View vault overview"
                  >
                    {vault.vaultName}
                  </button>
                  {breadcrumbSegments.map((seg, idx) => {
                    const folderPath = breadcrumbSegments.slice(0, idx + 1).join('/');
                    return (
                      <React.Fragment key={`${seg}-${idx}`}>
                        <span
                          aria-hidden="true"
                          className="text-neutral-300 dark:text-neutral-700"
                        >
                          /
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            expandFolderChain(folderPath);
                            setMobileFilesOpen(true);
                          }}
                          className="truncate rounded px-1 py-0.5 hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                          title={`Reveal /${folderPath}`}
                        >
                          {seg}
                        </button>
                      </React.Fragment>
                    );
                  })}
                  <span
                    aria-hidden="true"
                    className="text-neutral-300 dark:text-neutral-700"
                  >
                    /
                  </span>
                  <span className="truncate font-medium text-neutral-900 dark:text-neutral-100">
                    {activeNote.title}.md
                  </span>
                </div>

                {/* Controls */}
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
                      title={
                        isLive
                          ? 'Save to local .md file (⌘S)'
                          : 'Download updated .md file (⌘S)'
                      }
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

                  {/* Reload or Download */}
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

                  {/* Open in New Browser Tab (live disk vaults) */}
                  <button
                type="button"
                onClick={() => {
                  if (activeNote) {
                    setShowNoteGraphOverlay((v) => !v);
                  } else {
                    setVaultHomeView('graph');
                  }
                }}
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-500 transition-colors hover:text-blue-600 dark:text-neutral-400 dark:hover:text-blue-400"
                title="Open Graph View"
                aria-label="Open Graph View"
              >
                <Network className="h-3.5 w-3.5" />
              </button>

              {isLive && (
                    <button
                      type="button"
                      onClick={() =>
                        openNoteInBrowserTab(activeNote.path, vault.activeVaultId)
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition-colors hover:bg-neutral-50 hover:text-neutral-900 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                      title="Open file in new browser tab"
                      aria-label="Open file in new browser tab"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {/* Graph View Toggle */}
                  <button
                    type="button"
                    onClick={() => setShowNoteGraphOverlay((v) => !v)}
                    aria-pressed={showNoteGraphOverlay}
                    className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
                      showNoteGraphOverlay
                        ? 'border-[var(--folio-action)]/40 bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                        : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800'
                    }`}
                    title="Toggle Graph View (Local / Global)"
                  >
                    <Network className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Graph</span>
                  </button>

                  {/* Outline / Structure Panel Toggle (Desktop) */}
                  <button
                    type="button"
                    onClick={toggleOutline}
                    aria-pressed={showOutline}
                    className={`hidden h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors lg:inline-flex ${
                      showOutline
                        ? 'border-[var(--folio-action)]/40 bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                        : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800'
                    }`}
                    title="Toggle note outline & links panel"
                  >
                    <ListTree className="h-3.5 w-3.5" />
                    <span>Outline</span>
                  </button>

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

              {/* Editor + Optional Right Structure Outline */}
              {showNoteGraphOverlay ? (
                <div className="flex min-h-0 flex-1 flex-col p-4 lg:p-6">
                  <ObsidianGraphView
                    vault={vault}
                    customTagColors={customTagColors}
                    focusNotePath={activeNote.path}
                    initialScope="local"
                    onOpenNote={(p) => {
                      setShowNoteGraphOverlay(false);
                      openNote(p);
                    }}
                    onOpenNoteInNewTab={openNoteInNewTab}
                    onClose={() => setShowNoteGraphOverlay(false)}
                  />
                </div>
              ) : (
              <div className="flex min-h-0 flex-1">
                <div ref={editorScrollRef} className="min-w-0 flex-1 overflow-y-auto">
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

                    {/* Interactive Note Metadata & Tag Manager Strip */}
                    <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-2 text-xs text-neutral-500 dark:text-neutral-400">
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
                      <button
                type="button"
                onClick={() => {
                  if (activeNote) {
                    setShowNoteGraphOverlay((v) => !v);
                  } else {
                    setVaultHomeView('graph');
                  }
                }}
                className="grid size-9 shrink-0 place-items-center rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-500 transition-colors hover:text-blue-600 dark:text-neutral-400 dark:hover:text-blue-400"
                title="Open Graph View"
                aria-label="Open Graph View"
              >
                <Network className="h-3.5 w-3.5" />
              </button>

              {isLive && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {vault.autoSave ? 'Auto-save on' : 'Manual save (⌘S)'}
                          </span>
                        </>
                      )}

                      <span aria-hidden="true">·</span>

                      {/* Note Tags + Add Tag Popover */}
                      <div ref={noteTagMenuRef} className="relative flex flex-wrap items-center gap-1.5">
                        {activeNote.tags.map((tag) => {
                          const tTheme = getTaskTagColorTheme(
                            tag,
                            customTagColors
                          );
                          return (
                            <span
                              key={tag}
                              className={`group inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${tTheme.filterInactiveClass}`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setTagFilter((curr) =>
                                    curr.toLowerCase() === tag.toLowerCase()
                                      ? ''
                                      : tag
                                  );
                                  setMobileFilesOpen(true);
                                }}
                                className="hover:underline"
                                title={`Filter vault by #${tag}`}
                              >
                                #{tag}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  vault.removeTagFromNote(activeNote.path, tag)
                                }
                                className="rounded p-0.5 opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                                title={`Remove #${tag} from note`}
                                aria-label={`Remove ${tag} tag`}
                              >
                                <X className="size-2.5" />
                              </button>
                            </span>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => setShowNoteTagMenu((v) => !v)}
                          aria-expanded={showNoteTagMenu}
                          className="inline-flex items-center gap-1 rounded-md border border-dashed border-[var(--folio-line)] px-2 py-0.5 text-[11px] font-medium text-neutral-600 transition-colors hover:border-neutral-400 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
                          title="Add or manage tags on this note"
                        >
                          <Plus className="size-3" />
                          <span>Add tag</span>
                        </button>

                        <AnimatePresence>
                          {showNoteTagMenu && (
                            <motion.div
                              initial={{ opacity: 0, y: 4, scale: 0.98 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: 4, scale: 0.98 }}
                              transition={{ duration: 0.14 }}
                              className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-neutral-200 bg-white p-2.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                            >
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleAssignTagToActiveNote(noteTagDraft);
                                }}
                                className="flex items-center gap-1.5"
                              >
                                <Hash className="size-3.5 shrink-0 text-neutral-400" />
                                <input
                                  autoFocus
                                  type="text"
                                  value={noteTagDraft}
                                  onChange={(e) => setNoteTagDraft(e.target.value)}
                                  placeholder="Type tag name..."
                                  className="min-w-0 flex-1 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-400 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-100"
                                />
                                <button
                                  type="submit"
                                  disabled={!noteTagDraft.trim()}
                                  className="rounded-md folio-primary px-2 py-1 text-[11px] font-medium text-white disabled:opacity-40"
                                >
                                  Add
                                </button>
                              </form>

                              {combinedVaultTags.length > 0 && (
                                <div className="mt-2.5 max-h-48 space-y-1 overflow-y-auto border-t border-neutral-100 pt-2 dark:border-neutral-800">
                                  <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                                    Vault Tags
                                  </div>
                                  {combinedVaultTags.map((tag) => {
                                    const tTheme = getTaskTagColorTheme(
                                      tag,
                                      customTagColors
                                    );
                                    const isApplied = activeNote.tags.some(
                                      (t) => t.toLowerCase() === tag.toLowerCase()
                                    );
                                    return (
                                      <div key={tag} className="space-y-1">
                                        <div className="flex items-center justify-between gap-1 rounded-md px-1.5 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (isApplied) {
                                                vault.removeTagFromNote(
                                                  activeNote.path,
                                                  tag
                                                );
                                              } else {
                                                handleAssignTagToActiveNote(tag);
                                              }
                                            }}
                                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                          >
                                            <span
                                              className={`size-2 shrink-0 rounded-full ${tTheme.swatchClass}`}
                                            />
                                            <span
                                              className={`truncate text-xs font-medium ${tTheme.textClass}`}
                                            >
                                              #{tag}
                                            </span>
                                            {isApplied && (
                                              <Check className="ml-auto size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setColorPickerTag((curr) =>
                                                curr === tag ? null : tag
                                              )
                                            }
                                            className="rounded p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-800 dark:hover:bg-neutral-700 dark:hover:text-neutral-200"
                                            title={`Change #${tag} color`}
                                            aria-label={`Change ${tag} color`}
                                          >
                                            <Palette className="size-3" />
                                          </button>
                                        </div>
                                        {colorPickerTag === tag && (
                                          <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-neutral-50 px-2 py-1.5 dark:bg-[#191918]">
                                            {TASK_TAG_COLOR_PALETTE.map((c) => (
                                              <button
                                                key={c.key}
                                                type="button"
                                                onClick={() =>
                                                  handleSetTagColor(tag, c.key)
                                                }
                                                title={c.label}
                                                aria-label={`${c.label} color`}
                                                className={`size-4 rounded-full ${c.swatchClass} ${
                                                  tTheme.key === c.key
                                                    ? 'ring-2 ring-neutral-900 ring-offset-1 dark:ring-white'
                                                    : 'opacity-80 hover:opacity-100'
                                                }`}
                                              />
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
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
                        tagSuggestions={combinedVaultTags}
                        onSelectTag={(tag) => {
                          setTagFilter(tag);
                          setMobileFilesOpen(true);
                        }}
                        renderBaseBlock={(block, onUpdateYaml) => (
                          <ObsidianDatabaseView
                            vault={vault}
                            embedded
                            embeddedYaml={block.content}
                            onChangeEmbeddedYaml={onUpdateYaml}
                            customTagColors={customTagColors}
                            onOpenNote={openNote}
                            onOpenNoteInNewTab={openNoteInNewTab}
                            onSelectTag={(t) => {
                              setTagFilter(t);
                              setMobileFilesOpen(true);
                            }}
                          />
                        )}
                        renderQueryBlock={(block, onUpdateQuery) => (
                          <ObsidianQueryView
                            vault={vault}
                            queryText={block.content}
                            onChangeQuery={onUpdateQuery}
                            onOpenNote={openNote}
                            onOpenNoteInNewTab={openNoteInNewTab}
                          />
                        )}
                        renderCalloutContent={(block, onUpdateContent) => (
                          <ObsidianCalloutRichView
                            block={block}
                            vault={vault}
                            customTagColors={customTagColors}
                            onUpdateContent={onUpdateContent}
                            onOpenNote={openNote}
                            onOpenNoteInNewTab={openNoteInNewTab}
                            onSelectTag={(t) => {
                              setTagFilter(t);
                              setMobileFilesOpen(true);
                            }}
                          />
                        )}
                        renderEmbeddedBase={(target) => {
                          const resolved = vault.resolveWikilink(target);
                          const matchedBase = resolved
                            ? vault.baseFilesByPath[resolved]
                            : undefined;
                          if (!matchedBase) return null;
                          return (
                            <ObsidianDatabaseView
                              vault={vault}
                              embedded
                              baseRecord={matchedBase}
                              customTagColors={customTagColors}
                              onOpenNote={openNote}
                              onOpenNoteInNewTab={openNoteInNewTab}
                              onSelectTag={(t) => {
                                setTagFilter(t);
                                setMobileFilesOpen(true);
                              }}
                            />
                          );
                        }}
                        onChange={(nextBlocks) =>
                          vault.updateNoteBlocks(activeNote.path, nextBlocks)
                        }
                      />
                    ) : (
                      <textarea
                        value={activeNote.rawMarkdown}
                        onChange={(e) =>
                          vault.updateNoteRawMarkdown(
                            activeNote.path,
                            e.target.value
                          )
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
                              target.selectionStart = target.selectionEnd =
                                start + 2;
                            }, 0);
                          }
                        }}
                        placeholder="Write Markdown..."
                        spellCheck={false}
                        className="min-h-[460px] w-full resize-y rounded-lg border border-neutral-200 bg-[#F8F8F7] p-4 font-mono text-[13px] leading-relaxed text-neutral-800 outline-none transition-colors focus:border-neutral-400 dark:border-neutral-800 dark:bg-[#20201E] dark:text-neutral-200 dark:focus:border-neutral-600"
                      />
                    )}

                    {/* Inline Outgoing [[Wikilinks]] & Backlinks (shown when Outline panel is closed or on mobile/tablet) */}
                    {(activeNote.outgoingLinks.length > 0 ||
                      vault.backlinksForActive.length > 0) && (
                      <div
                        className={`mt-8 space-y-5 border-t border-neutral-200 pt-6 dark:border-neutral-800 ${
                          showOutline ? 'lg:hidden' : ''
                        }`}
                      >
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
                                const ctxResolved = wikiLinks?.resolveTarget(link.target);
                                const noteResolved = vault.resolveWikilink(link.target);
                                const isResolved = Boolean(noteResolved || ctxResolved?.exists);
                                const isProject = ctxResolved?.kind === 'project' && !noteResolved;
                                return (
                                  <button
                                    key={link.raw}
                                    type="button"
                                    onClick={(e) => {
                                      if (wikiLinks) {
                                        wikiLinks.openTarget(
                                          link.target,
                                          e.metaKey || e.ctrlKey
                                        );
                                      } else {
                                        void vault.openOrCreateWikilink(link.target);
                                      }
                                    }}
                                    className={`inline-flex items-center gap-1 font-medium hover:underline ${
                                      isResolved
                                        ? 'text-blue-600 dark:text-blue-400'
                                        : 'text-neutral-500 dark:text-neutral-400'
                                    }`}
                                    title={
                                      noteResolved
                                        ? `Open ${noteResolved}`
                                        : isProject
                                          ? `Open project "${ctxResolved?.label || link.target}"`
                                          : `Create new note "${link.target}.md"`
                                    }
                                  >
                                    <span>{link.alias || link.target}</span>
                                    {isProject && (
                                      <span className="text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                                        (project)
                                      </span>
                                    )}
                                    {!isResolved && (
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

                {/* RIGHT STRUCTURE & LINKS INSPECTOR PANEL (Desktop) */}
                {showOutline && (
                  <aside
                    aria-label="Note structure and links"
                    className="hidden w-64 shrink-0 flex-col overflow-y-auto border-l border-[var(--folio-line)] bg-[var(--folio-paper)]/65 p-4 lg:flex"
                  >
                    <div className="space-y-6">
                      {/* Headings Outline */}
                      <section className="space-y-2">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          <span>Note Outline</span>
                          {activeHeadings.length > 0 && (
                            <span className="font-mono tabular-nums text-neutral-400">
                              {activeHeadings.length}
                            </span>
                          )}
                        </div>
                        {activeHeadings.length > 0 ? (
                          <nav aria-label="Headings outline" className="space-y-0.5">
                            {activeHeadings.map((h) => (
                              <button
                                key={h.id}
                                type="button"
                                onClick={() => scrollToHeadingBlock(h.id)}
                                style={{ paddingLeft: `${(h.level - 1) * 10 + 6}px` }}
                                className="block w-full truncate rounded-md py-1 pr-2 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                                title={h.text}
                              >
                                <span className="mr-1.5 font-mono text-[10px] text-neutral-400">
                                  H{h.level}
                                </span>
                                <span>{h.text}</span>
                              </button>
                            ))}
                          </nav>
                        ) : (
                          <p className="text-xs text-neutral-500 dark:text-neutral-400">
                            Add headings (<code className="font-mono">#</code>,{' '}
                            <code className="font-mono">##</code>) to see the note outline.
                          </p>
                        )}
                      </section>

                      {/* Note Tags */}
                      <section className="space-y-2 border-t border-[var(--folio-line)] pt-4">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          <span>Tags</span>
                          <span className="font-mono tabular-nums text-neutral-400">
                            {activeNote.tags.length}
                          </span>
                        </div>
                        {activeNote.tags.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {activeNote.tags.map((tag) => {
                              const tTheme = getTaskTagColorTheme(tag, customTagColors);
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() =>
                                    setTagFilter((curr) =>
                                      curr.toLowerCase() === tag.toLowerCase()
                                        ? ''
                                        : tag
                                    )
                                  }
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${tTheme.filterInactiveClass}`}
                                >
                                  #{tag}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-neutral-500 dark:text-neutral-400">
                            Use <code className="font-mono">#tag</code> or <strong>+ Add tag</strong> above.
                          </p>
                        )}
                      </section>

                      {/* Linked Notes */}
                      <section className="space-y-2 border-t border-[var(--folio-line)] pt-4">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          <span>Outgoing Links</span>
                          <span className="font-mono tabular-nums text-neutral-400">
                            {activeNote.outgoingLinks.length}
                          </span>
                        </div>
                        {activeNote.outgoingLinks.length > 0 ? (
                          <div className="space-y-1">
                            {activeNote.outgoingLinks.map((link) => {
                              const ctxResolved = wikiLinks?.resolveTarget(link.target);
                              const noteResolved = vault.resolveWikilink(link.target);
                              const isResolved = Boolean(noteResolved || ctxResolved?.exists);
                              const isProject = ctxResolved?.kind === 'project' && !noteResolved;
                              return (
                                <button
                                  key={link.raw}
                                  type="button"
                                  onClick={(e) => {
                                    if (wikiLinks) {
                                      wikiLinks.openTarget(
                                        link.target,
                                        e.metaKey || e.ctrlKey
                                      );
                                    } else {
                                      void vault.openOrCreateWikilink(link.target);
                                    }
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-neutral-200/60 dark:hover:bg-neutral-800 ${
                                    isResolved
                                      ? 'font-medium text-blue-600 dark:text-blue-400'
                                      : 'text-neutral-500 dark:text-neutral-400'
                                  }`}
                                  title={
                                    noteResolved
                                      ? `Open ${noteResolved}`
                                      : isProject
                                        ? `Open project "${ctxResolved?.label || link.target}"`
                                        : `Create "${link.target}.md"`
                                  }
                                >
                                  <span className="truncate">
                                    {link.alias || link.target}
                                  </span>
                                  {isProject ? (
                                    <span className="shrink-0 text-[10px] text-emerald-600 dark:text-emerald-400">
                                      project
                                    </span>
                                  ) : !isResolved ? (
                                    <span className="shrink-0 text-[10px] text-neutral-400">
                                      + new
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-neutral-500 dark:text-neutral-400">
                            Use <code className="font-mono">[[Note]]</code> to link notes.
                          </p>
                        )}
                      </section>

                      {/* Backlinks */}
                      <section className="space-y-2 border-t border-[var(--folio-line)] pt-4">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          <span>Backlinks</span>
                          <span className="font-mono tabular-nums text-neutral-400">
                            {vault.backlinksForActive.length}
                          </span>
                        </div>
                        {vault.backlinksForActive.length > 0 ? (
                          <div className="space-y-1.5">
                            {vault.backlinksForActive.map((bl) => (
                              <button
                                key={bl.sourcePath}
                                type="button"
                                onClick={() => void vault.selectNote(bl.sourcePath)}
                                className="block w-full rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-2 text-left transition-colors hover:border-neutral-400 dark:hover:border-neutral-600"
                              >
                                <div className="truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">
                                  {bl.sourceTitle}
                                </div>
                                <div className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                                  {bl.snippet}
                                </div>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-neutral-500 dark:text-neutral-400">
                            No incoming backlinks yet.
                          </p>
                        )}
                      </section>
                    </div>
                  </aside>
                )}
              </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
