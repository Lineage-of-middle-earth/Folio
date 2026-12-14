import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Columns3,
  Database,
  FilePlus2,
  FileText,
  Folder,
  Hash,
  LayoutGrid,
  List,
  Plus,
  Save,
  Search,
  SquarePlus,
  Table2,
  Trash2,
} from 'lucide-react';
import { ObsidianBaseRecord, ObsidianNoteRecord } from '../types/workspace';
import { ObsidianVaultController } from '../hooks/useObsidianVault';
import {
  DEFAULT_OBSIDIAN_BASE_YAML,
  evaluateBaseFilterNode,
  formatBaseColumnLabel,
  getNoteFieldValue,
  parseObsidianBase,
} from '../lib/obsidianBase';
import {
  FrontmatterProperty,
  getParentFolderPath,
  parseFrontmatterProperties,
} from '../lib/obsidianMarkdown';
import { TaskTagColorKey, getTaskTagColorTheme } from '../lib/tagColors';

interface ObsidianDatabaseViewProps {
  vault: ObsidianVaultController;
  baseRecord?: ObsidianBaseRecord | null;
  embedded?: boolean;
  embeddedYaml?: string;
  onChangeEmbeddedYaml?: (nextYaml: string) => void;
  customTagColors: Record<string, TaskTagColorKey>;
  onOpenNote: (path: string) => void;
  onOpenNoteInNewTab: (path: string) => void;
  onSelectTag?: (tag: string) => void;
}

const BUILTIN_COLUMN_KEYS = new Set([
  'file.name',
  'name',
  'title',
  'file.folder',
  'folder',
  'file.path',
  'path',
  'file.tags',
  'tags',
  'file.links',
  'links',
  'file.words',
  'words',
  'file.mtime',
  'updated',
  'modified',
  'file.ext',
  'ext',
]);

function isBuiltinColumn(colKey: string): boolean {
  return BUILTIN_COLUMN_KEYS.has(colKey.trim().toLowerCase());
}

export const ObsidianDatabaseView: React.FC<ObsidianDatabaseViewProps> = ({
  vault,
  baseRecord = null,
  embedded = false,
  embeddedYaml,
  onChangeEmbeddedYaml,
  customTagColors,
  onOpenNote,
  onOpenNoteInNewTab,
  onSelectTag,
}) => {
  const rawYamlSource = baseRecord
    ? baseRecord.rawContent
    : embeddedYaml !== undefined
    ? embeddedYaml
    : null;
  const parsedBase = useMemo(
    () =>
      rawYamlSource !== null
        ? parseObsidianBase(
            rawYamlSource,
            baseRecord?.title || (embedded ? 'Database' : 'Database')
          )
        : null,
    [rawYamlSource, baseRecord?.title, embedded]
  );

  const [selectedViewIdx, setSelectedViewIdx] = useState(0);
  const [fallbackLayout, setFallbackLayout] = useState<'table' | 'cards' | 'list' | 'board'>(
    'table'
  );
  const [boardGroupByOverride, setBoardGroupByOverride] = useState<string>('');
  const [draggedNotePath, setDraggedNotePath] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<string | null>(null);
  const [creatingQuickNote, setCreatingQuickNote] = useState(false);
  const [quickNoteTitle, setQuickNoteTitle] = useState('');
  const [showYamlEditor, setShowYamlEditor] = useState(false);
  const [dbSearch, setDbSearch] = useState('');
  const [dbFolderFilter, setDbFolderFilter] = useState('');
  const [dbTagFilter, setDbTagFilter] = useState('');
  const [manualSort, setManualSort] = useState<{
    col: string;
    dir: 'ASC' | 'DESC';
  } | null>(null);
  const [extraColumns, setExtraColumns] = useState<string[]>([]);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumnDraft, setNewColumnDraft] = useState('');
  const [editingCell, setEditingCell] = useState<{
    path: string;
    propKey: string;
  } | null>(null);
  const [cellDraft, setCellDraft] = useState('');
  const [confirmDeleteBase, setConfirmDeleteBase] = useState(false);

  const activeViewConfig = parsedBase
    ? parsedBase.views[Math.min(selectedViewIdx, parsedBase.views.length - 1)] ||
      parsedBase.views[0]
    : null;

  const effectiveLayout: 'table' | 'cards' | 'list' | 'board' = activeViewConfig
    ? activeViewConfig.type
    : fallbackLayout;

  const effectiveSortCol = manualSort
    ? manualSort.col
    : activeViewConfig && activeViewConfig.sort.length > 0
    ? activeViewConfig.sort[0].property
    : 'file.mtime';
  const effectiveSortDir = manualSort
    ? manualSort.dir
    : activeViewConfig && activeViewConfig.sort.length > 0
    ? activeViewConfig.sort[0].direction
    : 'DESC';

  // Build hydrated note rows (use stub records for notes still scanning)
  const allNoteEntries = useMemo(() => {
    return vault.notePaths.map((path) => {
      const existing = vault.notesByPath[path];
      const note: ObsidianNoteRecord = existing || {
        path,
        title: path.split('/').pop()?.replace(/\.md$/i, '') || path,
        rawMarkdown: '',
        frontmatter: '',
        blocks: [],
        tags: [],
        outgoingLinks: [],
        dirty: false,
        isSaving: false,
        lastSavedAt: null,
        lastModified: 0,
      };
      const props = parseFrontmatterProperties(note.frontmatter);
      return { note, props };
    });
  }, [vault.notePaths, vault.notesByPath]);

  // Discover all YAML frontmatter keys across the vault
  const discoveredPropKeys = useMemo(() => {
    const keys = new Map<string, string>();
    for (const { props } of allNoteEntries) {
      for (const p of props) {
        if (p.key.toLowerCase() === 'tags' || p.key.toLowerCase() === 'tag') {
          continue;
        }
        const lower = p.key.toLowerCase();
        if (!keys.has(lower)) {
          keys.set(lower, p.key);
        }
      }
    }
    return Array.from(keys.values());
  }, [allNoteEntries]);

  const columns = useMemo(() => {
    if (activeViewConfig && activeViewConfig.order.length > 0) {
      const combined = [...activeViewConfig.order];
      for (const col of extraColumns) {
        if (!combined.some((c) => c.toLowerCase() === col.toLowerCase())) {
          combined.push(col);
        }
      }
      return combined;
    }
    const baseCols = ['file.name', 'file.folder', 'file.tags'];
    const customCols = [...discoveredPropKeys];
    for (const extra of extraColumns) {
      if (!customCols.some((c) => c.toLowerCase() === extra.toLowerCase())) {
        customCols.push(extra);
      }
    }
    return [...baseCols, ...customCols, 'file.words', 'file.mtime'];
  }, [activeViewConfig, discoveredPropKeys, extraColumns]);

  const filteredAndSortedRows = useMemo(() => {
    const formulas = parsedBase?.formulas || {};
    const q = dbSearch.trim().toLowerCase();
    let list = allNoteEntries.filter(({ note, props }) => {
      if (
        parsedBase?.filters &&
        !evaluateBaseFilterNode(parsedBase.filters, note, props, formulas)
      ) {
        return false;
      }
      if (
        activeViewConfig?.filters &&
        !evaluateBaseFilterNode(activeViewConfig.filters, note, props, formulas)
      ) {
        return false;
      }
      if (dbFolderFilter) {
        const folder = getParentFolderPath(note.path) || 'Vault root';
        if (folder !== dbFolderFilter) return false;
      }
      if (dbTagFilter) {
        const target = dbTagFilter.toLowerCase();
        if (
          !note.tags.some(
            (t) => t.toLowerCase() === target || t.toLowerCase().startsWith(`${target}/`)
          )
        ) {
          return false;
        }
      }
      if (q) {
        const folder = getParentFolderPath(note.path).toLowerCase();
        const tagsStr = note.tags.join(' ').toLowerCase();
        const propStr = props.map((p) => `${p.key}:${p.value}`).join(' ').toLowerCase();
        if (
          !note.title.toLowerCase().includes(q) &&
          !folder.includes(q) &&
          !tagsStr.includes(q) &&
          !propStr.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const sortRules = manualSort
      ? [{ property: manualSort.col, direction: manualSort.dir }]
      : activeViewConfig && activeViewConfig.sort.length > 0
      ? activeViewConfig.sort
      : [{ property: effectiveSortCol, direction: effectiveSortDir }];

    list = [...list].sort((a, b) => {
      for (const rule of sortRules) {
        const valA = getNoteFieldValue(a.note, rule.property, a.props, formulas);
        const valB = getNoteFieldValue(b.note, rule.property, b.props, formulas);
        const numA = Number(valA);
        const numB = Number(valB);
        let cmp = 0;
        if (valA !== '' && valB !== '' && !Number.isNaN(numA) && !Number.isNaN(numB)) {
          cmp = numA - numB;
        } else {
          cmp = valA.localeCompare(valB, undefined, { sensitivity: 'base' });
        }
        if (cmp !== 0) {
          return rule.direction === 'ASC' ? cmp : -cmp;
        }
      }
      return 0;
    });

    if (activeViewConfig?.limit && activeViewConfig.limit > 0) {
      list = list.slice(0, activeViewConfig.limit);
    }
    return list;
  }, [
    activeViewConfig,
    allNoteEntries,
    dbFolderFilter,
    dbSearch,
    dbTagFilter,
    effectiveSortCol,
    effectiveSortDir,
    manualSort,
    parsedBase,
  ]);

  const folderOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of vault.notePaths) {
      set.add(getParentFolderPath(p) || 'Vault root');
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' })
    );
  }, [vault.notePaths]);

  const handleToggleSort = (col: string) => {
    setManualSort((prev) => {
      if (prev && prev.col === col) {
        return { col, dir: prev.dir === 'ASC' ? 'DESC' : 'ASC' };
      }
      return { col, dir: 'ASC' };
    });
  };

  const commitCellEdit = (note: ObsidianNoteRecord, propKey: string, val: string) => {
    const cleanProp = propKey.replace(/^note\./i, '');
    vault.updateNoteProperty(note.path, cleanProp, val);
    setEditingCell(null);
    setCellDraft('');
  };

  const handleAddPropertyColumn = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newColumnDraft.trim().replace(/[:\s]+/g, '_');
    if (!clean) return;
    if (!columns.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setExtraColumns((prev) => [...prev, clean]);
    }
    setNewColumnDraft('');
    setAddingColumn(false);
  };

  const handleCreateBaseSnapshot = async () => {
    const yaml = `views:\n  - type: ${effectiveLayout}\n    name: ${baseRecord?.title || 'Notes Database'}\n    order:\n${columns
      .map((c) => `      - ${c}`)
      .join('\n')}\n    sort:\n      - property: ${effectiveSortCol}\n        direction: ${effectiveSortDir}\n`;
    const baseName = dbFolderFilter
      ? `${dbFolderFilter.split('/').pop()} Database`
      : 'Vault Database';
    await vault.createBaseFile('', baseName, yaml || DEFAULT_OBSIDIAN_BASE_YAML);
  };

  const handleQuickCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickNoteTitle.trim() || `Note ${vault.notePaths.length + 1}`;
    const targetFolder =
      dbFolderFilter && dbFolderFilter !== 'Vault root' ? dbFolderFilter : '';
    const createdPath = await vault.createNote(targetFolder, title);
    setQuickNoteTitle('');
    setCreatingQuickNote(false);
    if (createdPath) {
      onOpenNote(createdPath);
    }
  };

  // Effective groupBy property for Board / Kanban view
  const effectiveBoardGroupBy = useMemo(() => {
    if (boardGroupByOverride) return boardGroupByOverride;
    if (activeViewConfig?.groupBy) return activeViewConfig.groupBy;
    if (discoveredPropKeys.some((k) => k.toLowerCase() === 'status')) return 'status';
    if (discoveredPropKeys.some((k) => k.toLowerCase() === 'priority')) return 'priority';
    if (discoveredPropKeys.length > 0) return discoveredPropKeys[0];
    return 'file.folder';
  }, [activeViewConfig?.groupBy, boardGroupByOverride, discoveredPropKeys]);

  const boardGroups = useMemo(() => {
    const map = new Map<string, typeof filteredAndSortedRows>();
    const formulas = parsedBase?.formulas || {};
    for (const row of filteredAndSortedRows) {
      const rawVal = getNoteFieldValue(row.note, effectiveBoardGroupBy, row.props, formulas).trim();
      const bucket = rawVal || 'Unassigned';
      const existing = map.get(bucket);
      if (existing) {
        existing.push(row);
      } else {
        map.set(bucket, [row]);
      }
    }
    const entries = Array.from(map.entries());
    entries.sort(([a], [b]) => {
      if (a === 'Unassigned') return 1;
      if (b === 'Unassigned') return -1;
      return a.localeCompare(b, undefined, { sensitivity: 'base' });
    });
    return entries;
  }, [effectiveBoardGroupBy, filteredAndSortedRows, parsedBase?.formulas]);

  const getNoteExcerpt = (note: ObsidianNoteRecord): string => {
    for (const b of note.blocks) {
      if (b.type === 'paragraph' || b.type === 'quote' || b.type === 'bullet') {
        const clean = b.content.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a || t).trim();
        if (clean) {
          return clean.length > 110 ? `${clean.slice(0, 107)}...` : clean;
        }
      }
    }
    return '';
  };

  const renderCellValue = (
    note: ObsidianNoteRecord,
    props: FrontmatterProperty[],
    colKey: string
  ) => {
    const lower = colKey.trim().toLowerCase();

    if (lower === 'file.name' || lower === 'name' || lower === 'title') {
      return (
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey) {
                e.preventDefault();
                onOpenNoteInNewTab(note.path);
                return;
              }
              onOpenNote(note.path);
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onOpenNoteInNewTab(note.path);
              }
            }}
            className="flex min-w-0 items-center gap-2 text-left font-medium text-neutral-900 hover:text-blue-600 dark:text-neutral-100 dark:hover:text-blue-400"
            title={`Open "${note.title}" · Ctrl+click or middle-click for new tab`}
          >
            <FileText className="size-3.5 shrink-0 text-neutral-400" />
            <span className="truncate">{note.title}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenNoteInNewTab(note.path)}
            className="shrink-0 rounded p-1 text-neutral-400 opacity-0 transition-opacity hover:bg-neutral-200/70 hover:text-neutral-900 group-hover/dbrow:opacity-100 dark:hover:bg-neutral-700 dark:hover:text-neutral-100"
            title={`Open "${note.title}" in new tab`}
            aria-label={`Open ${note.title} in new tab`}
          >
            <SquarePlus className="size-3" />
          </button>
        </div>
      );
    }

    if (lower === 'file.folder' || lower === 'folder') {
      const folder = getParentFolderPath(note.path) || 'Vault root';
      return (
        <span className="inline-flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
          <Folder className="size-3 shrink-0 opacity-70" />
          <span className="truncate">{folder}</span>
        </span>
      );
    }

    if (lower === 'file.tags' || lower === 'tags') {
      if (note.tags.length === 0) {
        return <span className="text-xs text-neutral-300 dark:text-neutral-700">—</span>;
      }
      return (
        <div className="flex flex-wrap gap-1">
          {note.tags.slice(0, 4).map((tag) => {
            const theme = getTaskTagColorTheme(tag, customTagColors);
            return (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  if (onSelectTag) {
                    onSelectTag(tag);
                  } else {
                    setDbTagFilter((curr) => (curr === tag ? '' : tag));
                  }
                }}
                className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium ${theme.filterInactiveClass}`}
              >
                #{tag}
              </button>
            );
          })}
          {note.tags.length > 4 && (
            <span className="text-[11px] text-neutral-400">+{note.tags.length - 4}</span>
          )}
        </div>
      );
    }

    if (isBuiltinColumn(colKey)) {
      const val = getNoteFieldValue(note, colKey, props, parsedBase?.formulas);
      return (
        <span className="font-mono text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
          {val || '—'}
        </span>
      );
    }

    if (lower.startsWith('formula.')) {
      const val = getNoteFieldValue(note, colKey, props, parsedBase?.formulas);
      return (
        <span className="text-xs font-medium text-neutral-800 dark:text-neutral-200">
          {val || '—'}
        </span>
      );
    }

    // Editable YAML frontmatter property cell
    const propName = colKey.replace(/^note\./i, '');
    const isEditing =
      editingCell?.path === note.path &&
      editingCell?.propKey.toLowerCase() === propName.toLowerCase();
    const currentValue = getNoteFieldValue(
      note,
      colKey,
      props,
      parsedBase?.formulas
    );

    if (isEditing) {
      return (
        <input
          autoFocus
          type="text"
          value={cellDraft}
          onChange={(e) => setCellDraft(e.target.value)}
          onBlur={() => commitCellEdit(note, propName, cellDraft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCellEdit(note, propName, cellDraft);
            } else if (e.key === 'Escape') {
              setEditingCell(null);
              setCellDraft('');
            }
          }}
          className="w-full rounded border border-blue-500 bg-white px-2 py-0.5 text-xs text-neutral-900 outline-none dark:bg-neutral-900 dark:text-neutral-100"
        />
      );
    }

    return (
      <button
        type="button"
        onClick={() => {
          setEditingCell({ path: note.path, propKey: propName });
          setCellDraft(currentValue);
        }}
        title="Click to edit property"
        className="w-full rounded px-1 py-0.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
      >
        {currentValue ? (
          <span>{currentValue}</span>
        ) : (
          <span className="text-neutral-300 dark:text-neutral-700">—</span>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {/* Database Header & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {parsedBase ? (
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-0.5">
              {parsedBase.views.map((v, idx) => {
                const isActive = idx === selectedViewIdx && !showYamlEditor;
                return (
                  <button
                    key={`${v.name}-${idx}`}
                    type="button"
                    onClick={() => {
                      setShowYamlEditor(false);
                      setSelectedViewIdx(idx);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                        : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                    }`}
                  >
                    {v.type === 'cards' ? (
                      <LayoutGrid className="size-3.5" />
                    ) : v.type === 'list' ? (
                      <List className="size-3.5" />
                    ) : v.type === 'board' ? (
                      <Columns3 className="size-3.5" />
                    ) : (
                      <Table2 className="size-3.5" />
                    )}
                    <span>{v.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-paper)] p-0.5">
              <button
                type="button"
                onClick={() => setFallbackLayout('table')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  fallbackLayout === 'table'
                    ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                }`}
              >
                <Table2 className="size-3.5" />
                <span>Table</span>
              </button>
              <button
                type="button"
                onClick={() => setFallbackLayout('cards')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  fallbackLayout === 'cards'
                    ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                }`}
              >
                <LayoutGrid className="size-3.5" />
                <span>Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setFallbackLayout('list')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  fallbackLayout === 'list'
                    ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                }`}
              >
                <List className="size-3.5" />
                <span>List</span>
              </button>
              <button
                type="button"
                onClick={() => setFallbackLayout('board')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  fallbackLayout === 'board'
                    ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#191918] dark:text-neutral-100'
                    : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400'
                }`}
              >
                <Columns3 className="size-3.5" />
                <span>Board</span>
              </button>
            </div>
          )}

          <span className="font-mono text-xs text-neutral-500 tabular-nums dark:text-neutral-400">
            {filteredAndSortedRows.length}{' '}
            {filteredAndSortedRows.length === 1 ? 'note' : 'notes'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {embeddedYaml !== undefined ? (
            <button
              type="button"
              onClick={() => setShowYamlEditor((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                showYamlEditor
                  ? 'border-[var(--folio-action)] bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                  : 'border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800'
              }`}
            >
              <Code2 className="size-3.5" />
              <span>{showYamlEditor ? 'View Database' : 'Edit Base YAML'}</span>
            </button>
          ) : !baseRecord ? (
            <button
              type="button"
              onClick={() => void handleCreateBaseSnapshot()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
              title="Save this database view as a .base file in your vault"
            >
              <Database className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Save as .base</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowYamlEditor((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  showYamlEditor
                    ? 'border-[var(--folio-action)] bg-[var(--folio-tint)] text-[var(--folio-ink)]'
                    : 'border-[var(--folio-line)] bg-[var(--folio-panel)] text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800'
                }`}
              >
                <Code2 className="size-3.5" />
                <span>{showYamlEditor ? 'Back to Table' : 'Edit .base YAML'}</span>
              </button>
              <button
                type="button"
                onClick={() => void vault.saveBaseNow(baseRecord.path)}
                disabled={!baseRecord.dirty && vault.mode === 'live-fs'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 dark:text-neutral-200 dark:hover:bg-neutral-800"
              >
                <Save className="size-3.5" />
                <span>{baseRecord.dirty ? 'Save .base' : 'Saved'}</span>
              </button>
              {confirmDeleteBase ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteBase(false);
                    void vault.deleteNote(baseRecord.path);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                >
                  Confirm Delete
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteBase(true)}
                  className="rounded-lg border border-[var(--folio-line)] p-1.5 text-neutral-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                  title="Delete .base file"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Filters Toolbar */}
      {!showYamlEditor && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={dbSearch}
              onChange={(e) => setDbSearch(e.target.value)}
              placeholder="Filter notes or properties..."
              className="w-full rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] py-1.5 pl-8 pr-2.5 text-xs text-neutral-900 placeholder:text-neutral-400 dark:text-neutral-100"
            />
          </div>

          <select
            value={dbFolderFilter}
            onChange={(e) => setDbFolderFilter(e.target.value)}
            aria-label="Filter by folder"
            className="rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
          >
            <option value="">All folders</option>
            {folderOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <select
            value={dbTagFilter}
            onChange={(e) => setDbTagFilter(e.target.value)}
            aria-label="Filter by tag"
            className="rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
          >
            <option value="">All tags</option>
            {vault.allTags.map((t) => (
              <option key={t} value={t}>
                #{t}
              </option>
            ))}
          </select>

          {addingColumn ? (
            <form onSubmit={handleAddPropertyColumn} className="flex items-center gap-1">
              <input
                autoFocus
                type="text"
                value={newColumnDraft}
                onChange={(e) => setNewColumnDraft(e.target.value)}
                placeholder="Property name (e.g. status)"
                className="w-40 rounded-lg border border-[var(--folio-action)] bg-[var(--folio-panel)] px-2 py-1 text-xs outline-none dark:text-neutral-100"
              />
              <button
                type="submit"
                className="rounded-lg folio-primary px-2.5 py-1 text-xs font-medium text-white"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setAddingColumn(false)}
                className="rounded-lg px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAddingColumn(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[var(--folio-line)] px-2.5 py-1.5 text-xs font-medium text-neutral-600 hover:border-neutral-400 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-neutral-100"
            >
              <Plus className="size-3.5" />
              <span>Property</span>
            </button>
          )}

          {creatingQuickNote ? (
            <form onSubmit={(e) => void handleQuickCreateNote(e)} className="flex items-center gap-1">
              <input
                autoFocus
                type="text"
                value={quickNoteTitle}
                onChange={(e) => setQuickNoteTitle(e.target.value)}
                placeholder="New note title..."
                className="w-40 rounded-lg border border-[var(--folio-action)] bg-[var(--folio-panel)] px-2 py-1 text-xs outline-none dark:text-neutral-100"
              />
              <button
                type="submit"
                className="rounded-lg folio-primary px-2.5 py-1 text-xs font-medium text-white"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingQuickNote(false);
                  setQuickNoteTitle('');
                }}
                className="rounded-lg px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingQuickNote(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
            >
              <FilePlus2 className="size-3.5" />
              <span>New Note</span>
            </button>
          )}
        </div>
      )}

      {/* Raw .base YAML Source Mode */}
      {rawYamlSource !== null && showYamlEditor ? (
        <div className="space-y-2">
          <textarea
            value={rawYamlSource}
            onChange={(e) => {
              if (baseRecord) {
                vault.updateBaseRaw(baseRecord.path, e.target.value);
              } else if (onChangeEmbeddedYaml) {
                onChangeEmbeddedYaml(e.target.value);
              }
            }}
            rows={embedded ? 14 : 18}
            spellCheck={false}
            className="w-full rounded-xl border border-[var(--folio-line)] bg-[var(--folio-panel)] p-4 font-mono text-xs leading-relaxed text-neutral-900 outline-none focus:border-[var(--folio-action)] dark:text-neutral-100"
          />
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Obsidian Bases YAML syntax (`filters`, `formulas`, `properties`, `views`, `order`, `sort`, `limit`). Changes sync automatically to disk.
          </p>
        </div>
      ) : effectiveLayout === 'table' ? (
        /* TABLE VIEW */
        <div className="overflow-x-auto rounded-xl border border-[var(--folio-line)] bg-[var(--folio-panel)]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--folio-line)] bg-[var(--folio-paper)]">
                {columns.map((colKey) => {
                  const isSorted = effectiveSortCol.toLowerCase() === colKey.toLowerCase();
                  return (
                    <th
                      key={colKey}
                      className="whitespace-nowrap border-r border-[var(--folio-line)] px-3 py-2 text-xs font-semibold text-neutral-600 last:border-r-0 dark:text-neutral-300"
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleSort(colKey)}
                        className="inline-flex items-center gap-1 hover:text-neutral-900 dark:hover:text-neutral-100"
                      >
                        <span>{formatBaseColumnLabel(colKey, parsedBase?.properties)}</span>
                        {isSorted &&
                          (effectiveSortDir === 'ASC' ? (
                            <ArrowUp className="size-3 opacity-75" />
                          ) : (
                            <ArrowDown className="size-3 opacity-75" />
                          ))}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--folio-line)]">
              {filteredAndSortedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-8 text-center text-xs text-neutral-500 dark:text-neutral-400"
                  >
                    No notes match the current database filters.
                  </td>
                </tr>
              ) : (
                filteredAndSortedRows.map(({ note, props }) => (
                  <tr
                    key={note.path}
                    className="group/dbrow transition-colors hover:bg-neutral-50/80 dark:hover:bg-neutral-800/40"
                  >
                    {columns.map((colKey) => (
                      <td
                        key={colKey}
                        className="max-w-[240px] border-r border-[var(--folio-line)] px-3 py-2 align-middle last:border-r-0"
                      >
                        {renderCellValue(note, props, colKey)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : effectiveLayout === 'cards' ? (
        /* CARDS VIEW */
        filteredAndSortedRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--folio-line)] px-4 py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
            No notes match the current database filters.
          </div>
        ) : (
        <div
          className={
            embedded
              ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
              : 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3'
          }
        >
          {filteredAndSortedRows.map(({ note, props }) => {
            const excerpt = getNoteExcerpt(note);
            const cardCols = columns
              .filter(
                (c) =>
                  !['file.name', 'name', 'title', 'file.folder', 'folder', 'file.tags', 'tags'].includes(
                    c.toLowerCase()
                  )
              )
              .slice(0, 5);
            return (
            <div
              key={note.path}
              className="group/dbcard flex min-w-0 flex-col justify-between overflow-hidden rounded-xl border border-[var(--folio-line)] bg-[var(--folio-panel)] p-4 transition-colors hover:border-[var(--folio-action)]/45"
            >
              <div className="min-w-0 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenNote(note.path)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        onOpenNoteInNewTab(note.path);
                      }
                    }}
                    className="min-w-0 flex-1 text-left text-sm font-semibold text-neutral-900 hover:text-blue-600 dark:text-neutral-100 dark:hover:text-blue-400"
                  >
                    <span className="block break-words">{note.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenNoteInNewTab(note.path)}
                    className="shrink-0 rounded p-1 text-neutral-400 opacity-0 hover:bg-neutral-200/70 hover:text-neutral-900 group-hover/dbcard:opacity-100 dark:hover:bg-neutral-700"
                    title="Open in new tab"
                  >
                    <SquarePlus className="size-3.5" />
                  </button>
                </div>
                <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                  {getParentFolderPath(note.path) || 'Vault root'}
                </div>
                {excerpt && (
                  <p className="line-clamp-2 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                    {excerpt}
                  </p>
                )}
                {cardCols.length > 0 ? (
                  <div className="space-y-1.5 pt-1 text-xs">
                    {cardCols.map((colKey) => {
                      const canEdit = !isBuiltinColumn(colKey) && !colKey.toLowerCase().startsWith('formula.');
                      const propName = colKey.replace(/^note\./i, '');
                      const val = getNoteFieldValue(
                        note,
                        colKey,
                        props,
                        parsedBase?.formulas
                      );
                      const isEditingCardCell =
                        canEdit &&
                        editingCell?.path === note.path &&
                        editingCell?.propKey.toLowerCase() === propName.toLowerCase();
                      return (
                        <div key={colKey} className="flex items-center justify-between gap-2">
                          <span className="shrink-0 text-neutral-400">
                            {formatBaseColumnLabel(colKey, parsedBase?.properties)}
                          </span>
                          {isEditingCardCell ? (
                            <input
                              autoFocus
                              type="text"
                              value={cellDraft}
                              onChange={(e) => setCellDraft(e.target.value)}
                              onBlur={() => commitCellEdit(note, propName, cellDraft)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitCellEdit(note, propName, cellDraft);
                                } else if (e.key === 'Escape') {
                                  setEditingCell(null);
                                  setCellDraft('');
                                }
                              }}
                              className="w-32 rounded border border-blue-500 bg-white px-1.5 py-0.5 text-right text-xs text-neutral-900 outline-none dark:bg-neutral-900 dark:text-neutral-100"
                            />
                          ) : canEdit ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCell({ path: note.path, propKey: propName });
                                setCellDraft(val);
                              }}
                              title="Click to edit property"
                              className="min-w-0 truncate rounded px-1 py-0.5 text-right font-medium text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                            >
                              {val || <span className="text-neutral-300 dark:text-neutral-600">—</span>}
                            </button>
                          ) : (
                            <span className="min-w-0 truncate font-medium text-neutral-700 dark:text-neutral-300">
                              {val || '—'}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : props.filter((p) => p.key.toLowerCase() !== 'tags').length > 0 ? (
                  <div className="space-y-1 pt-1 text-xs">
                    {props
                      .filter((p) => p.key.toLowerCase() !== 'tags')
                      .slice(0, 4)
                      .map((p) => (
                        <div key={p.key} className="flex items-center justify-between gap-2">
                          <span className="shrink-0 text-neutral-400">{p.key}</span>
                          <span className="min-w-0 truncate font-medium text-neutral-700 dark:text-neutral-300">
                            {p.value || '—'}
                          </span>
                        </div>
                      ))}
                  </div>
                ) : null}
              </div>
              {note.tags.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1 border-t border-[var(--folio-line)] pt-2">
                  {note.tags.slice(0, 4).map((t) => {
                    const theme = getTaskTagColorTheme(t, customTagColors);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          if (onSelectTag) onSelectTag(t);
                          else setDbTagFilter((curr) => (curr === t ? '' : t));
                        }}
                        className={`inline-flex max-w-full items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${theme.filterInactiveClass}`}
                      >
                        <Hash className="size-2.5 shrink-0 opacity-75" />
                        <span className="truncate">{t}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
          })}
        </div>
        )
      ) : effectiveLayout === 'board' ? (
        /* BOARD / KANBAN VIEW */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <div className="flex items-center gap-2">
              <span>Group by:</span>
              <select
                value={effectiveBoardGroupBy}
                onChange={(e) => setBoardGroupByOverride(e.target.value)}
                aria-label="Group board by property"
                className="rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2 py-1 text-xs font-medium text-neutral-800 dark:text-neutral-200"
              >
                <option value="status">status</option>
                <option value="priority">priority</option>
                <option value="file.folder">Folder</option>
                {discoveredPropKeys
                  .filter((k) => k.toLowerCase() !== 'status' && k.toLowerCase() !== 'priority')
                  .map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
              </select>
            </div>
            {!isBuiltinColumn(effectiveBoardGroupBy) && (
              <span className="text-[11px] text-neutral-400">
                Drag cards between columns to update `{effectiveBoardGroupBy}`
              </span>
            )}
          </div>

          {filteredAndSortedRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--folio-line)] px-4 py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
              No notes match the current database filters.
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-2">
              {boardGroups.map(([groupName, groupRows]) => {
                const isWritableGroup = !isBuiltinColumn(effectiveBoardGroupBy);
                const isDropTarget = dragOverColumn === groupName;
                return (
                  <div
                    key={groupName}
                    onDragOver={(e) => {
                      if (!isWritableGroup || !draggedNotePath) return;
                      e.preventDefault();
                      setDragOverColumn(groupName);
                    }}
                    onDragLeave={() => {
                      if (dragOverColumn === groupName) setDragOverColumn(null);
                    }}
                    onDrop={(e) => {
                      if (!isWritableGroup || !draggedNotePath) return;
                      e.preventDefault();
                      const cleanProp = effectiveBoardGroupBy.replace(/^note\./i, '');
                      const nextVal = groupName === 'Unassigned' ? '' : groupName;
                      vault.updateNoteProperty(draggedNotePath, cleanProp, nextVal);
                      setDraggedNotePath(null);
                      setDragOverColumn(null);
                    }}
                    className={`flex min-w-[250px] max-w-[290px] flex-1 shrink-0 flex-col rounded-xl border p-2.5 transition-colors ${
                      isDropTarget
                        ? 'border-[var(--folio-action)] bg-[var(--folio-tint)]/40'
                        : 'border-[var(--folio-line)] bg-[var(--folio-paper)]'
                    }`}
                  >
                    <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
                      <span className="truncate text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                        {groupName}
                      </span>
                      <span className="rounded-full bg-neutral-200/80 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">
                        {groupRows.length}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {groupRows.map(({ note, props }) => (
                        <div
                          key={note.path}
                          draggable={isWritableGroup}
                          onDragStart={() => setDraggedNotePath(note.path)}
                          onDragEnd={() => {
                            setDraggedNotePath(null);
                            setDragOverColumn(null);
                          }}
                          className={`group/bcard rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] p-3 shadow-2xs transition-colors hover:border-[var(--folio-action)]/45 ${
                            isWritableGroup ? 'cursor-grab active:cursor-grabbing' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenNote(note.path)}
                              className="min-w-0 flex-1 text-left text-xs font-semibold text-neutral-900 hover:text-blue-600 dark:text-neutral-100 dark:hover:text-blue-400"
                            >
                              <span className="block break-words">{note.title}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenNoteInNewTab(note.path)}
                              className="shrink-0 rounded p-0.5 text-neutral-400 opacity-0 hover:bg-neutral-200/70 hover:text-neutral-900 group-hover/bcard:opacity-100 dark:hover:bg-neutral-700"
                              title="Open in new tab"
                            >
                              <SquarePlus className="size-3" />
                            </button>
                          </div>
                          <div className="mt-1 truncate text-[10px] text-neutral-400">
                            {getParentFolderPath(note.path) || 'Vault root'}
                          </div>
                          {note.tags.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1">
                              {note.tags.slice(0, 3).map((t) => {
                                const theme = getTaskTagColorTheme(t, customTagColors);
                                return (
                                  <span
                                    key={t}
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${theme.filterInactiveClass}`}
                                  >
                                    #{t}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          {props
                            .filter(
                              (p) =>
                                p.key.toLowerCase() !== 'tags' &&
                                p.key.toLowerCase() !== effectiveBoardGroupBy.toLowerCase()
                            )
                            .slice(0, 2)
                            .map((p) => (
                              <div
                                key={p.key}
                                className="mt-1.5 flex items-center justify-between gap-2 text-[10px]"
                              >
                                <span className="text-neutral-400">{p.key}</span>
                                <span className="truncate font-medium text-neutral-600 dark:text-neutral-300">
                                  {p.value}
                                </span>
                              </div>
                            ))}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* LIST VIEW */
        filteredAndSortedRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--folio-line)] px-4 py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
            No notes match the current database filters.
          </div>
        ) : (
        <div className="divide-y divide-[var(--folio-line)] rounded-xl border border-[var(--folio-line)] bg-[var(--folio-panel)]">
          {filteredAndSortedRows.map(({ note }) => (
            <div
              key={note.path}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
            >
              <button
                type="button"
                onClick={() => onOpenNote(note.path)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <FileText className="size-4 shrink-0 text-neutral-400" />
                <span className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-100">
                  {note.title}
                </span>
                <span className="truncate text-xs text-neutral-400">
                  {getParentFolderPath(note.path) || 'Vault root'}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-2">
                {note.tags.slice(0, 3).map((t) => {
                  const theme = getTaskTagColorTheme(t, customTagColors);
                  return (
                    <span
                      key={t}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${theme.filterInactiveClass}`}
                    >
                      #{t}
                    </span>
                  );
                })}
                <button
                  type="button"
                  onClick={() => onOpenNoteInNewTab(note.path)}
                  className="rounded p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-900 dark:hover:bg-neutral-700"
                  title="Open in new tab"
                >
                  <SquarePlus className="size-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
        )
      )}
    </div>
  );
};
