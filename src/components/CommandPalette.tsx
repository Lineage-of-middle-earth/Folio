import React, { useEffect, useMemo, useRef, useId, useState } from 'react';
import { BookOpen, Calendar, Files, FileText, Kanban, KeyRound, LayoutGrid, RefreshCw, Search, HardDrive, Sparkles } from 'lucide-react';
import {
  ObsidianQuickSearchNote,
  ProjectTabView,
  ProjectWorkspace,
  WorkspaceArea,
  StandalonePage,
} from '../types/workspace';

interface CommandPaletteProps {
  isOpen: boolean;
  projects: ProjectWorkspace[];
  pages: StandalonePage[];
  onSelectPage: (id: string) => void;
  obsidianNotes?: ObsidianQuickSearchNote[];
  obsidianVaultName?: string | null;
  onClose: () => void;
  onSelectArea: (area: WorkspaceArea) => void;
  onSelectProject: (projectId: string, tab: ProjectTabView, itemId?: string) => void;
  onSelectObsidianNote?: (path: string, vaultId?: string) => void;
  onOpenGeminiAssistant?: () => void;
  onOpenGeminiSettings?: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  projects,
  pages,
  onSelectPage,
  obsidianNotes = [],
  obsidianVaultName = null,
  onClose,
  onSelectArea,
  onSelectProject,
  onSelectObsidianNote,
  onOpenGeminiAssistant,
  onOpenGeminiSettings,
}) => {
  const [query, setQuery] = useState('');

  const [highlight, setHighlight] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const resultsId = useId();

  useEffect(() => {
    if (isOpen) {
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
      setQuery('');
      setHighlight(0);
    }
  }, [isOpen]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const entries: Array<{
      id: string;
      label: string;
      subtitle: string;
      icon: React.ReactNode;
      action: () => void;
    }> = [
      {
        id: 'nav-overview',
        label: 'Home & Workspace Overview',
        subtitle: 'Workspace',
        icon: <LayoutGrid className="h-4 w-4 text-neutral-500" />,
        action: () => onSelectArea('overview'),
      },
      {
        id: 'nav-daily-planner',
        label: 'Daily Tasks, Habits & Notes Calendar',
        subtitle: 'Local Planner · Work · Personal · Custom Tags',
        icon: <Calendar className="h-4 w-4 text-blue-600" />,
        action: () => onSelectArea('daily-planner'),
      },
      {
        id: 'nav-sync',
        label: 'Workspace Sync Hub',
        subtitle: 'Drive · Sheets · Docs',
        icon: <RefreshCw className="h-4 w-4 text-neutral-500" />,
        action: () => onSelectArea('sync-hub'),
      },
      {
        id: 'nav-drive',
        label: 'Google Drive Explorer',
        subtitle: 'Files',
        icon: <HardDrive className="h-4 w-4 text-neutral-500" />,
        action: () => onSelectArea('drive-browser'),
      },
      {
        id: 'nav-obsidian',
        label: 'Obsidian Vault',
        subtitle: obsidianVaultName
          ? `${obsidianVaultName} · Local Markdown`
          : 'Connect local .md folder',
        icon: <BookOpen className="h-4 w-4 text-violet-600 dark:text-violet-400" />,
        action: () => onSelectArea('obsidian'),
      },
      ...(onOpenGeminiAssistant
        ? [
            {
              id: 'nav-gemini-assistant',
              label: 'Ask Gemini Assistant',
              subtitle: 'Workspace AI Side Panel · Ctrl/Cmd+J',
              icon: <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />,
              action: onOpenGeminiAssistant,
            },
          ]
        : []),
      ...(onOpenGeminiSettings
        ? [
            {
              id: 'nav-gemini-settings',
              label: 'Gemini AI Settings (API Key & Model)',
              subtitle: 'Stored in browser localStorage',
              icon: <KeyRound className="h-4 w-4 text-blue-500" />,
              action: onOpenGeminiSettings,
            },
          ]
        : []),
    ];

    for (const page of pages) {
      entries.push({
        id: `page-${page.id}`,
        label: page.title,
        subtitle: 'Workspace page',
        icon: <FileText className="h-4 w-4 text-blue-500" />,
        action: () => onSelectPage(page.id),
      });
    }

    for (const note of obsidianNotes) {
      const tagSuffix = note.tags.length > 0 ? ` · ${note.tags.slice(0, 3).map((t) => `#${t}`).join(' ')}` : '';
      const vaultPrefix = note.vaultName ? `${note.vaultName} / ` : '';
      entries.push({
        id: `obsidian-note-${note.vaultId || 'active'}-${note.path}`,
        label: note.title,
        subtitle: `Obsidian · ${vaultPrefix}${note.folder || 'Vault root'}${tagSuffix}`,
        icon: <BookOpen className="h-3.5 w-3.5 text-violet-500" />,
        action: () => {
          if (onSelectObsidianNote) {
            onSelectObsidianNote(note.path, note.vaultId);
          } else {
            onSelectArea('obsidian');
          }
        },
      });
    }

    for (const project of projects) {
      entries.push({
        id: `proj-page-${project.id}`,
        label: `${project.icon} ${project.title} — Brief & Page`,
        subtitle: 'Google Doc Page',
        icon: <FileText className="h-4 w-4 text-blue-600" />,
        action: () => onSelectProject(project.id, 'page'),
      });
      entries.push({
        id: `proj-docs-${project.id}`,
        label: `${project.icon} ${project.title} — Documents`,
        subtitle: `${(project.docId ? 1 : 0) + project.extraDocs.length} doc pages`,
        icon: <Files className="h-4 w-4 text-blue-500" />,
        action: () => onSelectProject(project.id, 'docs'),
      });
      for (const extraDoc of project.extraDocs) {
        entries.push({
          id: `extradoc-${project.id}-${extraDoc.id}`,
          label: extraDoc.title,
          subtitle: `${project.title} · Document Page`,
          icon: <FileText className="h-3.5 w-3.5 text-neutral-400" />,
          action: () => onSelectProject(project.id, 'docs', extraDoc.id),
        });
      }
      entries.push({
        id: `proj-board-${project.id}`,
        label: `${project.icon} ${project.title} — Task Board`,
        subtitle: `${project.tasks.length} tasks in Sheet`,
        icon: <Kanban className="h-4 w-4 text-emerald-600" />,
        action: () => onSelectProject(project.id, 'board'),
      });
      for (const task of project.tasks) {
        entries.push({
          id: `task-${project.id}-${task.id}`,
          label: task.title,
          subtitle: `${project.title} · ${task.status} · ${task.priority}`,
          icon: <Kanban className="h-3.5 w-3.5 text-neutral-400" />,
          action: () => onSelectProject(project.id, 'board', task.id),
        });
      }
    }

    if (!q) return entries.slice(0, 14);
    return entries
      .filter(
        (e) =>
          e.label.toLowerCase().includes(q) ||
          e.subtitle.toLowerCase().includes(q)
      )
      .slice(0, 16);
  }, [
    query,
    pages,
    onSelectPage,
    projects,
    obsidianNotes,
    obsidianVaultName,
    onSelectArea,
    onSelectProject,
    onSelectObsidianNote,
    onOpenGeminiAssistant,
    onOpenGeminiSettings,
  ]);

  const activeIndex = Math.min(highlight, items.length - 1);
  const choose = (index: number) => {
    if (items[index]) {
      items[index].action();
      onClose();
    }
  };

  useEffect(() => {
    if (isOpen && activeIndex >= 0) {
      document.getElementById(`${resultsId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, isOpen, resultsId]);

  return (
    <dialog ref={dialog} aria-label="Search workspace"
      className="folio-search-dialog rounded-xl border border-neutral-200 bg-white text-neutral-900 shadow-2xl dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-100"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === dialog.current) onClose(); }}>
      <div>
        <div className="flex items-center gap-3 border-b border-neutral-200 px-4 py-3 dark:border-neutral-700">
          <Search className="h-4 w-4 shrink-0 text-neutral-500" />
          <input autoFocus role="combobox" aria-autocomplete="list" aria-expanded={isOpen}
            aria-controls={resultsId} aria-label="Search workspace"
            aria-activedescendant={activeIndex >= 0 ? `${resultsId}-${activeIndex}` : undefined}
            placeholder="Find a page, project, task or note…" value={query}
            onChange={(event) => { setQuery(event.target.value); setHighlight(0); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !items.length) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setHighlight((activeIndex + step + items.length) % items.length);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(activeIndex);
              }
            }}
            className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" />
          <button type="button" aria-label="Close search" onClick={onClose} className="rounded border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-600">Esc</button>
        </div>
        <div role="listbox" aria-label="Search results" id={resultsId} className="max-h-[min(50dvh,24rem)] overflow-y-auto p-2">
          {items.map((item, i) => (
            <div role="option" key={item.id} id={`${resultsId}-${i}`} aria-selected={i === activeIndex}
              onMouseMove={() => setHighlight(i)} onClick={() => choose(i)}
              className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 aria-selected:bg-neutral-100 dark:aria-selected:bg-neutral-800">
              {item.icon}
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{item.label}</div>
                <div className="truncate text-xs text-neutral-500 dark:text-neutral-400">{item.subtitle}</div>
              </div>
            </div>
          ))}
        </div>
        {items.length === 0 && <p role="status" className="px-4 pb-6 text-sm text-neutral-500">No matches. Try a different name or keyword.</p>}
        <div className="border-t border-neutral-200 px-4 py-2 text-xs text-neutral-500 dark:border-neutral-700">↑ ↓ to navigate · Enter to open</div>
      </div>
    </dialog>
  );
};
