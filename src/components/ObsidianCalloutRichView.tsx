import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Code2,
  FolderKanban,
  Info,
  Link2,
  ListTodo,
  Sparkles,
} from 'lucide-react';
import { DocBlock } from '../types/workspace';
import { ObsidianVaultController } from '../hooks/useObsidianVault';
import { TaskTagColorKey, getTaskTagColorTheme } from '../lib/tagColors';
import { splitInlineWikilinks, useWikiLinks } from '../lib/wikiLinkContext';
import { renderInlineMarkdownText } from '../lib/inlineMarkdown';
import { ObsidianDatabaseView } from './ObsidianDatabaseView';
import { ObsidianQueryView } from './ObsidianQueryView';

interface ObsidianCalloutRichViewProps {
  block: DocBlock;
  vault: ObsidianVaultController;
  customTagColors: Record<string, TaskTagColorKey>;
  onUpdateContent: (nextContent: string) => void;
  onOpenNote: (path: string) => void;
  onOpenNoteInNewTab: (path: string) => void;
  onSelectTag?: (tag: string) => void;
}

type CalloutSegment =
  | { kind: 'text'; value: string; startLine: number; endLine: number }
  | { kind: 'base'; value: string; startLine: number; endLine: number }
  | { kind: 'query'; value: string; startLine: number; endLine: number }
  | { kind: 'callout'; calloutTag: string; content: string; startLine: number; endLine: number }
  | { kind: 'embed-base'; target: string };

function parseCalloutBodySegments(bodyLines: string[]): CalloutSegment[] {
  const segments: CalloutSegment[] = [];
  let textBuffer: string[] = [];
  let textStart = 0;

  const flushText = (endIdx: number) => {
    const joined = textBuffer.join('\n').trim();
    if (joined) {
      segments.push({
        kind: 'text',
        value: joined,
        startLine: textStart,
        endLine: endIdx,
      });
    }
    textBuffer = [];
  };

  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      if (lang === 'base' || lang === 'query') {
        flushText(i - 1);
        const startLine = i + 1;
        const innerLines: string[] = [];
        i++;
        while (i < bodyLines.length && !bodyLines[i].trim().startsWith('```')) {
          innerLines.push(bodyLines[i]);
          i++;
        }
        segments.push({
          kind: lang,
          value: innerLines.join('\n'),
          startLine,
          endLine: i - 1,
        });
        textStart = i + 1;
        continue;
      }
    }

    const embedMatch = trimmed.match(
      /^!\[\[([^\[\]\n]+\.base)(?:#[^\[\]\n|]*)?(?:\|[^\[\]\n]*)?\]\]$/i
    );
    if (embedMatch) {
      flushText(i - 1);
      segments.push({ kind: 'embed-base', target: embedMatch[1].trim() });
      textStart = i + 1;
      continue;
    }

    // Nested callout (> [!type] Title) inside a callout or multi-column container
    const nestedCalloutMatch = line.match(
      /^\s*>\s*\[!([A-Za-z0-9_-]+)\]([+-])?\s*(.*)$/
    );
    if (nestedCalloutMatch) {
      flushText(i - 1);
      const startLine = i;
      const cType = nestedCalloutMatch[1];
      const foldMark = nestedCalloutMatch[2] || '';
      const parts: string[] = [];
      if (nestedCalloutMatch[3].trim()) {
        parts.push(nestedCalloutMatch[3].trim());
      }
      while (i + 1 < bodyLines.length && /^\s*>/.test(bodyLines[i + 1])) {
        i++;
        parts.push(bodyLines[i].replace(/^\s*>\s?/, ''));
      }
      segments.push({
        kind: 'callout',
        calloutTag: foldMark ? `${cType}|${foldMark}` : cType,
        content: parts.join('\n').trim(),
        startLine,
        endLine: i,
      });
      textStart = i + 1;
      continue;
    }

    if (textBuffer.length === 0) textStart = i;
    textBuffer.push(line);
  }

  flushText(bodyLines.length - 1);
  return segments;
}

export const ObsidianCalloutRichView: React.FC<ObsidianCalloutRichViewProps> = ({
  block,
  vault,
  customTagColors,
  onUpdateContent,
  onOpenNote,
  onOpenNoteInNewTab,
  onSelectTag,
}) => {
  const [rawType, foldMark] = (block.calloutTag || 'note').split('|');
  const typeLower = (rawType || 'note').toLowerCase();
  const isFoldable = foldMark === '+' || foldMark === '-';
  const [isOpen, setIsOpen] = useState(foldMark !== '-');
  const [editingRaw, setEditingRaw] = useState(false);
  const wikiLinks = useWikiLinks();

  const lines = useMemo(() => block.content.split('\n'), [block.content]);
  const titleLine = lines[0] || 'Callout';
  const bodyLines = useMemo(() => lines.slice(1), [lines]);
  const segments = useMemo(() => parseCalloutBodySegments(bodyLines), [bodyLines]);

  const replaceSegmentLines = (startLine: number, endLine: number, nextBlockText: string) => {
    const nextInnerLines = nextBlockText.split('\n');
    const updatedBody = [
      ...bodyLines.slice(0, startLine),
      ...nextInnerLines,
      ...bodyLines.slice(endLine + 1),
    ];
    onUpdateContent([titleLine, ...updatedBody].join('\n'));
  };

  const renderInlineText = (text: string) => {
    const inlineSegs = splitInlineWikilinks(text);
    return inlineSegs.map((seg, idx) => {
      if (seg.kind === 'text') {
        return (
          <React.Fragment key={idx}>
            {renderInlineMarkdownText(seg.value)}
          </React.Fragment>
        );
      }
      if (seg.kind === 'tag') {
        const theme = getTaskTagColorTheme(seg.tag, customTagColors);
        return (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectTag?.(seg.tag);
            }}
            className={`inline-flex items-center rounded px-1.5 py-0.2 text-[0.9em] font-medium ${theme.filterInactiveClass}`}
          >
            #{seg.tag}
          </button>
        );
      }
      if (seg.kind === 'extlink') {
        return (
          <a
            key={idx}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-blue-600 underline underline-offset-4 dark:text-blue-400"
          >
            {seg.label}
          </a>
        );
      }
      const resolved = wikiLinks?.resolveTarget(seg.target);
      const isProject = resolved?.kind === 'project';
      return (
        <button
          key={idx}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            wikiLinks?.openTarget(seg.target, e.metaKey || e.ctrlKey);
          }}
          className="inline-flex items-baseline gap-1 rounded px-1 py-0.2 font-medium text-blue-600 underline decoration-blue-400/60 underline-offset-4 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
        >
          {isProject ? (
            <FolderKanban className="size-3.5 shrink-0 self-center" />
          ) : (
            <Link2 className="size-3 shrink-0 self-center opacity-75" />
          )}
          <span>{seg.alias || seg.target}</span>
        </button>
      );
    });
  };

  const headerIcon =
    typeLower === 'todo' ? (
      <ListTodo className="size-4 shrink-0 text-blue-600 dark:text-blue-400" />
    ) : typeLower === 'done' || typeLower === 'success' || typeLower === 'check' ? (
      <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
    ) : typeLower === 'tip' || typeLower === 'hint' ? (
      <Sparkles className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
    ) : (
      <Info className="size-4 shrink-0 text-blue-600 dark:text-blue-400" />
    );

  return (
    <div className="my-1.5 w-full rounded-xl border border-neutral-200 bg-[#F8F8F7] px-3.5 py-2.5 dark:border-neutral-800 dark:bg-[#20201E]">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            if (isFoldable || segments.length > 0) setIsOpen((o) => !o);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-semibold text-[#191918] dark:text-[#EDEDEC]"
        >
          {(isFoldable || segments.length > 0) && (
            <ChevronRight
              className={`size-3.5 shrink-0 text-neutral-400 transition-transform ${
                isOpen ? 'rotate-90' : ''
              }`}
            />
          )}
          {headerIcon}
          <span className="truncate">{renderInlineText(titleLine)}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setIsOpen(true);
            setEditingRaw((v) => !v);
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
          title="Edit callout Markdown"
        >
          <Code2 className="size-3" />
          <span>{editingRaw ? 'Preview' : 'Edit'}</span>
        </button>
      </div>

      {isOpen && (
        <div className="mt-3 space-y-3">
          {editingRaw ? (
            <textarea
              value={block.content}
              onChange={(e) => onUpdateContent(e.target.value)}
              rows={Math.max(4, block.content.split('\n').length)}
              spellCheck={false}
              className="w-full rounded-lg border border-neutral-200 bg-white p-2.5 font-mono text-xs text-neutral-900 outline-none focus:border-blue-500 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
            />
          ) : segments.length === 0 ? null : (() => {
            const renderSegment = (seg: CalloutSegment, sIdx: number) => {
              if (seg.kind === 'base') {
                return (
                  <div
                    key={sIdx}
                    className="rounded-xl border border-neutral-200/90 bg-white p-3 dark:border-neutral-800 dark:bg-[#191918]"
                  >
                    <ObsidianDatabaseView
                      vault={vault}
                      embedded
                      embeddedYaml={seg.value}
                      onChangeEmbeddedYaml={(nextYaml) =>
                        replaceSegmentLines(seg.startLine, seg.endLine, nextYaml)
                      }
                      customTagColors={customTagColors}
                      onOpenNote={onOpenNote}
                      onOpenNoteInNewTab={onOpenNoteInNewTab}
                      onSelectTag={onSelectTag}
                    />
                  </div>
                );
              }
              if (seg.kind === 'query') {
                return (
                  <div
                    key={sIdx}
                    className="rounded-xl border border-neutral-200/90 bg-white p-3 dark:border-neutral-800 dark:bg-[#191918]"
                  >
                    <ObsidianQueryView
                      vault={vault}
                      queryText={seg.value}
                      onChangeQuery={(nextQ) =>
                        replaceSegmentLines(seg.startLine, seg.endLine, nextQ)
                      }
                      onOpenNote={onOpenNote}
                      onOpenNoteInNewTab={onOpenNoteInNewTab}
                    />
                  </div>
                );
              }
              if (seg.kind === 'callout') {
                const nestedBlock: DocBlock = {
                  id: `${block.id}-nested-${sIdx}`,
                  type: 'callout',
                  calloutTag: seg.calloutTag,
                  content: seg.content,
                };
                return (
                  <ObsidianCalloutRichView
                    key={sIdx}
                    block={nestedBlock}
                    vault={vault}
                    customTagColors={customTagColors}
                    onUpdateContent={(nextNested) => {
                      const [cType, foldMark] = seg.calloutTag.split('|');
                      const marker = `[!${cType || 'note'}]${foldMark || ''}`;
                      const nestedLines = nextNested.split('\n');
                      const serialized = [
                        `> ${marker}${nestedLines[0] ? ` ${nestedLines[0]}` : ''}`,
                        ...nestedLines.slice(1).map((l) => `> ${l}`),
                      ].join('\n');
                      replaceSegmentLines(seg.startLine, seg.endLine, serialized);
                    }}
                    onOpenNote={onOpenNote}
                    onOpenNoteInNewTab={onOpenNoteInNewTab}
                    onSelectTag={onSelectTag}
                  />
                );
              }
              if (seg.kind === 'embed-base') {
                const resolved = vault.resolveWikilink(seg.target);
                const matchedBase = resolved
                  ? vault.baseFilesByPath[resolved]
                  : undefined;
                if (!matchedBase) return null;
                return (
                  <div
                    key={sIdx}
                    className="rounded-xl border border-neutral-200/90 bg-white p-3 dark:border-neutral-800 dark:bg-[#191918]"
                  >
                    <ObsidianDatabaseView
                      vault={vault}
                      embedded
                      baseRecord={matchedBase}
                      customTagColors={customTagColors}
                      onOpenNote={onOpenNote}
                      onOpenNoteInNewTab={onOpenNoteInNewTab}
                      onSelectTag={onSelectTag}
                    />
                  </div>
                );
              }
              return (
                <div
                  key={sIdx}
                  className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-700 dark:text-neutral-200"
                >
                  {renderInlineText(seg.value)}
                </div>
              );
            };

            const isMultiColumn =
              typeLower === 'multi-column' ||
              typeLower === 'columns' ||
              typeLower === 'grid' ||
              (segments.length >= 2 && segments.every((s) => s.kind === 'callout'));

            if (isMultiColumn) {
              return (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {segments.map((seg, sIdx) => renderSegment(seg, sIdx))}
                </div>
              );
            }

            return segments.map((seg, sIdx) => renderSegment(seg, sIdx));
          })()}
        </div>
      )}
    </div>
  );
};
