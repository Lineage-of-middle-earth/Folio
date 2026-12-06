import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Code2,
  Copy,
  ListPlus,
  Quote,
  Square,
} from 'lucide-react';

interface AssistantRichMessageProps {
  text: string;
  isStreaming?: boolean;
  canCreateProjectTasks?: boolean;
  projectTitle?: string;
  onAddSelectedTasks?: (titles: string[]) => void;
}

type ParsedSection =
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'code'; language: string; code: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'numbered'; items: string[] }
  | { kind: 'checklist'; items: Array<{ text: string; checked: boolean }> }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'divider' };

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((token, idx) => {
    if (!token) return null;
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-neutral-200/70 px-1 py-0.5 font-mono text-[11px] text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-neutral-900 dark:text-neutral-50">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('*') && token.endsWith('*') && token.length >= 2) {
      return (
        <em key={idx} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 underline decoration-blue-400/50 underline-offset-2 hover:text-blue-500 dark:text-blue-400"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line.trim());
}

function parseMarkdownSections(markdown: string): ParsedSection[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections: ParsedSection[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      sections.push({ kind: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      sections.push({ kind: 'divider' });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      sections.push({ kind: 'heading', level: 3, text: trimmed.slice(4).trim() });
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      sections.push({ kind: 'heading', level: 2, text: trimmed.slice(3).trim() });
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      sections.push({ kind: 'heading', level: 1, text: trimmed.slice(2).trim() });
      i += 1;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      sections.push({ kind: 'table', headers, rows });
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2).trim());
        i += 1;
      }
      sections.push({ kind: 'quote', lines: quoteLines });
      continue;
    }

    const todoRegex = /^(?:[-*+]|\d+\.)\s+\[( |x|X)\]\s+(.*)$/;
    if (todoRegex.test(trimmed)) {
      const items: Array<{ text: string; checked: boolean }> = [];
      while (i < lines.length) {
        const m = lines[i].trim().match(todoRegex);
        if (!m) break;
        items.push({ checked: m[1].toLowerCase() === 'x', text: m[2].trim() });
        i += 1;
      }
      sections.push({ kind: 'checklist', items });
      continue;
    }

    const bulletRegex = /^[-*+]\s+(.*)$/;
    if (bulletRegex.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const lineTrim = lines[i].trim();
        if (todoRegex.test(lineTrim)) break;
        const m = lineTrim.match(bulletRegex);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      sections.push({ kind: 'bullets', items });
      continue;
    }

    const numberedRegex = /^\d+\.\s+(.*)$/;
    if (numberedRegex.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length) {
        const lineTrim = lines[i].trim();
        if (todoRegex.test(lineTrim)) break;
        const m = lineTrim.match(numberedRegex);
        if (!m) break;
        items.push(m[1].trim());
        i += 1;
      }
      sections.push({ kind: 'numbered', items });
      continue;
    }

    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const nextTrim = lines[i].trim();
      if (
        !nextTrim ||
        nextTrim.startsWith('#') ||
        nextTrim.startsWith('```') ||
        nextTrim.startsWith('> ') ||
        nextTrim === '---' ||
        nextTrim === '***' ||
        todoRegex.test(nextTrim) ||
        bulletRegex.test(nextTrim) ||
        numberedRegex.test(nextTrim) ||
        (nextTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(nextTrim);
      i += 1;
    }
    sections.push({ kind: 'paragraph', text: paraLines.join(' ') });
  }

  return sections;
}

const CodeSectionCard: React.FC<{ language: string; code: string }> = ({
  language,
  code,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-[#141413]">
      <div className="flex items-center justify-between border-b border-neutral-200/80 bg-neutral-50 px-2.5 py-1 dark:border-neutral-800 dark:bg-[#1B1B19]">
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          <Code2 className="h-3 w-3" />
          <span>{language || 'code'}</span>
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-600" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-neutral-800 dark:text-neutral-200">
        <code>{code}</code>
      </pre>
    </div>
  );
};

const InteractiveChecklistCard: React.FC<{
  items: Array<{ text: string; checked: boolean }>;
  isStreaming?: boolean;
  canCreateProjectTasks?: boolean;
  projectTitle?: string;
  onAddSelectedTasks?: (titles: string[]) => void;
}> = ({
  items,
  isStreaming,
  canCreateProjectTasks,
  projectTitle,
  onAddSelectedTasks,
}) => {
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>(() => {
    const initial: Record<number, boolean> = {};
    items.forEach((item, idx) => {
      initial[idx] = item.checked;
    });
    return initial;
  });

  const [selectedForImport, setSelectedForImport] = useState<Record<number, boolean>>(() => {
    const initial: Record<number, boolean> = {};
    items.forEach((_, idx) => {
      initial[idx] = true;
    });
    return initial;
  });

  const selectedTitles = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ idx }) => selectedForImport[idx] ?? true)
    .map(({ item }) => item.text.replace(/\*\*/g, '').trim())
    .filter(Boolean);

  const completedCount = items.filter((_, idx) => checkedMap[idx]).length;

  return (
    <div className="my-2 rounded-xl border border-neutral-200 bg-white p-2.5 shadow-2xs dark:border-neutral-700/80 dark:bg-[#191918]">
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-neutral-100 pb-1.5 dark:border-neutral-800">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200">
          <CheckSquare className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span>Action Checklist</span>
        </span>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-mono text-[10px] tabular-nums text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
          {completedCount}/{items.length} done
        </span>
      </div>

      <div className="space-y-1.5">
        {items.map((item, idx) => {
          const isChecked = Boolean(checkedMap[idx]);
          const isSelected = selectedForImport[idx] ?? true;

          return (
            <div
              key={`${idx}-${item.text.slice(0, 12)}`}
              className="flex items-start gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
            >
              <button
                type="button"
                onClick={() => {
                  setCheckedMap((prev) => ({ ...prev, [idx]: !prev[idx] }));
                  if (canCreateProjectTasks) {
                    setSelectedForImport((prev) => ({ ...prev, [idx]: !(prev[idx] ?? true) }));
                  }
                }}
                className="mt-0.5 shrink-0 text-neutral-500 hover:text-blue-600 dark:text-neutral-400 dark:hover:text-blue-400"
                aria-label="Toggle checklist item"
              >
                {isChecked ? (
                  <CheckSquare className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
              </button>
              <span
                className={`flex-1 text-xs leading-relaxed ${
                  isChecked
                    ? 'text-neutral-400 line-through dark:text-neutral-500'
                    : 'text-neutral-800 dark:text-neutral-200'
                }`}
              >
                {renderInlineFormatting(item.text)}
              </span>
              {canCreateProjectTasks && !isStreaming && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedForImport((prev) => ({
                      ...prev,
                      [idx]: !(prev[idx] ?? true),
                    }))
                  }
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                    isSelected
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500'
                  }`}
                  title={isSelected ? 'Included in task import' : 'Excluded from task import'}
                >
                  {isSelected ? 'Include' : 'Skip'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {canCreateProjectTasks &&
        onAddSelectedTasks &&
        !isStreaming &&
        selectedTitles.length > 0 && (
          <div className="mt-2.5 flex items-center justify-end border-t border-neutral-100 pt-2 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => onAddSelectedTasks(selectedTitles)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-emerald-500"
            >
              <ListPlus className="h-3.5 w-3.5" />
              <span>
                Add {selectedTitles.length} to {projectTitle || 'project'}
              </span>
            </button>
          </div>
        )}
    </div>
  );
};

export const AssistantRichMessage: React.FC<AssistantRichMessageProps> = ({
  text,
  isStreaming = false,
  canCreateProjectTasks = false,
  projectTitle,
  onAddSelectedTasks,
}) => {
  const sections = useMemo(() => parseMarkdownSections(text), [text]);

  return (
    <div className="space-y-2 text-xs leading-relaxed text-neutral-800 dark:text-neutral-200">
      {sections.map((section, idx) => {
        switch (section.kind) {
          case 'heading':
            return (
              <div
                key={idx}
                className={
                  section.level === 1
                    ? 'pt-1 font-display text-sm font-semibold text-neutral-900 dark:text-neutral-50'
                    : section.level === 2
                    ? 'pt-1 font-display text-[13px] font-semibold text-neutral-900 dark:text-neutral-100'
                    : 'pt-0.5 font-display text-xs font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300'
                }
              >
                {renderInlineFormatting(section.text)}
              </div>
            );
          case 'paragraph':
            return (
              <p key={idx} className="leading-relaxed">
                {renderInlineFormatting(section.text)}
              </p>
            );
          case 'quote':
            return (
              <div
                key={idx}
                className="flex gap-2 rounded-lg border-l-2 border-blue-500 bg-blue-50/50 px-2.5 py-2 text-neutral-700 dark:border-blue-400 dark:bg-blue-950/20 dark:text-neutral-300"
              >
                <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                <div className="space-y-1">
                  {section.lines.map((line, lIdx) => (
                    <p key={lIdx}>{renderInlineFormatting(line)}</p>
                  ))}
                </div>
              </div>
            );
          case 'code':
            return (
              <CodeSectionCard
                key={idx}
                language={section.language}
                code={section.code}
              />
            );
          case 'bullets':
            return (
              <ul key={idx} className="space-y-1 pl-4">
                {section.items.map((item, iIdx) => (
                  <li key={iIdx} className="list-disc marker:text-neutral-400">
                    {renderInlineFormatting(item)}
                  </li>
                ))}
              </ul>
            );
          case 'numbered':
            return (
              <ol key={idx} className="space-y-1 pl-4">
                {section.items.map((item, iIdx) => (
                  <li key={iIdx} className="list-decimal marker:font-mono marker:text-[11px] marker:text-neutral-400">
                    {renderInlineFormatting(item)}
                  </li>
                ))}
              </ol>
            );
          case 'checklist':
            return (
              <InteractiveChecklistCard
                key={idx}
                items={section.items}
                isStreaming={isStreaming}
                canCreateProjectTasks={canCreateProjectTasks}
                projectTitle={projectTitle}
                onAddSelectedTasks={onAddSelectedTasks}
              />
            );
          case 'table':
            return (
              <div
                key={idx}
                className="my-2 overflow-x-auto rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-[#191918]"
              >
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead className="border-b border-neutral-200 bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E]">
                    <tr>
                      {section.headers.map((h, hIdx) => (
                        <th key={hIdx} className="px-2.5 py-1.5 font-semibold text-neutral-700 dark:text-neutral-200">
                          {renderInlineFormatting(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="border-b border-neutral-100 last:border-b-0 dark:border-neutral-800"
                      >
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-2.5 py-1.5 text-neutral-700 dark:text-neutral-300">
                            {renderInlineFormatting(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'divider':
            return <hr key={idx} className="border-neutral-200 dark:border-neutral-800" />;
          default:
            return null;
        }
      })}
    </div>
  );
};
