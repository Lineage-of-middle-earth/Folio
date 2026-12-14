import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Code2,
  FileText,
  Search,
  Square,
  SquarePlus,
} from 'lucide-react';
import { ObsidianVaultController } from '../hooks/useObsidianVault';
import { getParentFolderPath } from '../lib/obsidianMarkdown';

interface ObsidianQueryViewProps {
  vault: ObsidianVaultController;
  queryText: string;
  onChangeQuery?: (nextQuery: string) => void;
  onOpenNote: (path: string) => void;
  onOpenNoteInNewTab: (path: string) => void;
}

interface QueryMatchItem {
  path: string;
  title: string;
  folder: string;
  lineText?: string;
  checked?: boolean;
}

function stripQuotes(raw: string): string {
  const t = raw.trim();
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1);
  }
  return t;
}

function compileQueryMatcher(rawArg: string): (input: string) => boolean {
  const trimmed = rawArg.trim();
  if (trimmed.startsWith('/') && trimmed.endsWith('/') && trimmed.length > 2) {
    try {
      const rx = new RegExp(trimmed.slice(1, -1), 'i');
      return (input: string) => rx.test(input);
    } catch {
      // fall through to substring match
    }
  }
  const needle = stripQuotes(trimmed).toLowerCase();
  if (!needle) return () => true;
  return (input: string) => input.toLowerCase().includes(needle);
}

export const ObsidianQueryView: React.FC<ObsidianQueryViewProps> = ({
  vault,
  queryText,
  onChangeQuery,
  onOpenNote,
  onOpenNoteInNewTab,
}) => {
  const [showRaw, setShowRaw] = useState(false);

  const matches = useMemo<QueryMatchItem[]>(() => {
    const rawTokens =
      queryText.match(
        /(?:-?[A-Za-z0-9_-]+:(?:"[^"]*"|'[^']*'|\/(?:\\.|[^/\n])+\/|\S+)|"[^"]*"|'[^']*'|\S+)/g
      ) || [];
    if (rawTokens.length === 0) return [];

    let taskMode: 'todo' | 'done' | null = null;
    let taskMatcher: ((input: string) => boolean) | null = null;
    const includePaths: Array<(input: string) => boolean> = [];
    const excludePaths: Array<(input: string) => boolean> = [];
    const includeTags: string[] = [];
    const excludeTags: string[] = [];
    const textTerms: string[] = [];

    for (const rawTok of rawTokens) {
      const negated = rawTok.startsWith('-');
      const tok = negated ? rawTok.slice(1) : rawTok;
      const lower = tok.toLowerCase();

      if (lower.startsWith('task-todo:') || lower.startsWith('task-done:')) {
        taskMode = lower.startsWith('task-done:') ? 'done' : 'todo';
        taskMatcher = compileQueryMatcher(tok.slice(10));
      } else if (lower.startsWith('path:')) {
        const rawArg = tok.slice(5).trim();
        if (rawArg) {
          (negated ? excludePaths : includePaths).push(compileQueryMatcher(rawArg));
        }
      } else if (lower.startsWith('tag:')) {
        const val = stripQuotes(tok.slice(4)).replace(/^#/, '').toLowerCase();
        if (val) (negated ? excludeTags : includeTags).push(val);
      } else {
        const clean = stripQuotes(tok).toLowerCase();
        if (clean) textTerms.push(clean);
      }
    }

    const out: QueryMatchItem[] = [];
    for (const path of vault.notePaths) {
      const note = vault.notesByPath[path];
      if (!note) continue;
      const folder = getParentFolderPath(path) || 'Vault root';

      if (includePaths.length && !includePaths.some((fn) => fn(path))) {
        continue;
      }
      if (excludePaths.some((fn) => fn(path))) {
        continue;
      }
      if (
        includeTags.length &&
        !includeTags.every((t) =>
          note.tags.some((nt) => nt.toLowerCase() === t || nt.toLowerCase().startsWith(`${t}/`))
        )
      ) {
        continue;
      }
      if (
        excludeTags.some((t) =>
          note.tags.some((nt) => nt.toLowerCase() === t || nt.toLowerCase().startsWith(`${t}/`))
        )
      ) {
        continue;
      }

      if (taskMode) {
        const lines = note.rawMarkdown.split(/\r?\n/);
        for (const line of lines) {
          const m = line.match(/^\s*(?:>\s*)*[-*+]\s+\[([ xX])\]\s+(.*)$/);
          if (!m) continue;
          const isChecked = m[1].toLowerCase() === 'x';
          if (taskMode === 'todo' && isChecked) continue;
          if (taskMode === 'done' && !isChecked) continue;
          const text = m[2].trim();
          const lowerLine = text.toLowerCase();
          if (taskMatcher && !taskMatcher(text)) continue;
          if (textTerms.length && !textTerms.every((t) => lowerLine.includes(t))) continue;
          out.push({
            path,
            title: note.title,
            folder,
            lineText: text,
            checked: isChecked,
          });
        }
      } else {
        const hay = `${note.title}\n${note.rawMarkdown}`.toLowerCase();
        if (textTerms.every((t) => hay.includes(t))) {
          out.push({
            path,
            title: note.title,
            folder,
          });
        }
      }
    }

    return out.slice(0, 120);
  }, [queryText, vault.notePaths, vault.notesByPath]);

  const querySummary = useMemo(() => {
    const lower = queryText.toLowerCase();
    if (lower.includes('task-todo:')) return 'Tasks To Do';
    if (lower.includes('task-done:')) return 'Completed Tasks';
    if (lower.includes('tag:')) return 'Tagged Notes';
    if (lower.includes('path:')) return 'Folder Query';
    return 'Vault Query';
  }, [queryText]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
          <Search className="size-3.5 text-blue-600 dark:text-blue-400" />
          <span className="font-medium text-neutral-800 dark:text-neutral-100">
            {querySummary}
          </span>
          <span className="rounded bg-neutral-100 px-1.5 py-0.2 font-mono text-[10px] tabular-nums text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
            {matches.length} {matches.length === 1 ? 'match' : 'matches'}
          </span>
        </div>
        {onChangeQuery && (
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--folio-line)] bg-[var(--folio-panel)] px-2 py-1 text-[11px] font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            <Code2 className="size-3" />
            <span>{showRaw ? 'View Results' : 'Edit Query'}</span>
          </button>
        )}
      </div>

      {showRaw && onChangeQuery ? (
        <textarea
          value={queryText}
          onChange={(e) => onChangeQuery(e.target.value)}
          rows={Math.max(2, queryText.split('\n').length)}
          spellCheck={false}
          className="w-full rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)] p-2.5 font-mono text-xs text-neutral-900 outline-none focus:border-[var(--folio-action)] dark:text-neutral-100"
        />
      ) : matches.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--folio-line)] px-3 py-4 text-center text-xs text-neutral-500 dark:text-neutral-400">
          No matching items across loaded notes.
        </div>
      ) : (
        <div className="max-h-72 divide-y divide-[var(--folio-line)] overflow-y-auto rounded-lg border border-[var(--folio-line)] bg-[var(--folio-panel)]">
          {matches.map((item, idx) => (
            <div
              key={`${item.path}-${idx}`}
              className="group/qrow flex items-start justify-between gap-2 px-3 py-2 text-xs hover:bg-neutral-50 dark:hover:bg-neutral-800/40"
            >
              <button
                type="button"
                onClick={() => onOpenNote(item.path)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenNoteInNewTab(item.path);
                  }
                }}
                className="flex min-w-0 flex-1 items-start gap-2 text-left"
              >
                {item.checked !== undefined ? (
                  item.checked ? (
                    <CheckSquare className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Square className="mt-0.5 size-3.5 shrink-0 text-neutral-400" />
                  )
                ) : (
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-neutral-400" />
                )}
                <span className="min-w-0 flex-1">
                  {item.lineText ? (
                    <>
                      <span
                        className={`block break-words text-neutral-800 dark:text-neutral-100 ${
                          item.checked ? 'line-through opacity-70' : ''
                        }`}
                      >
                        {item.lineText}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                        {item.title} · {item.folder}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="block truncate font-medium text-neutral-800 dark:text-neutral-100">
                        {item.title}
                      </span>
                      <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                        {item.folder}
                      </span>
                    </>
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onOpenNoteInNewTab(item.path)}
                className="shrink-0 rounded p-1 text-neutral-400 opacity-0 hover:bg-neutral-200/70 hover:text-neutral-900 group-hover/qrow:opacity-100 dark:hover:bg-neutral-700"
                title={`Open "${item.title}" in new tab`}
              >
                <SquarePlus className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
