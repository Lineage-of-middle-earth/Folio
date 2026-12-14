import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Database,
  ExternalLink,
  FilePlus2,
  FileText,
  FolderKanban,
  GripVertical,
  HardDrive,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  Info,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Sparkles,
  SquareCheck,
  Table2,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { DocBlock, DocBlockType, ProjectDocPage } from '../types/workspace';
import { uid } from '../lib/googleWorkspaceApi';
import { shouldHandleSpaClick } from '../lib/folioUrls';
import {
  hasInlineMarkdownFormatting,
  renderInlineMarkdownText,
} from '../lib/inlineMarkdown';
import {
  isMarkdownTableRow,
  isMarkdownTableSeparator,
  parseMarkdownTable,
  serializeMarkdownTable,
  STARTER_MARKDOWN_TABLE,
} from '../lib/markdownTable';
import { getTaskTagColorTheme, loadCustomTagColors, type TaskTagColorKey } from '../lib/tagColors';
import { splitInlineWikilinks, useWikiLinks, type WikiLinkSuggestion } from '../lib/wikiLinkContext';
import { BlockAiBar } from './BlockAiBar';

interface BlockEditorProps {
  blocks: DocBlock[];
  linkedPages?: ProjectDocPage[];
  onChange: (nextBlocks: DocBlock[]) => void;
  compact?: boolean;
  documentTitle?: string;
  onCreateSubPage?: (title: string, replaceBlockId?: string) => void;
  onOpenPageDoc?: (docId: string) => void;
  tagSuggestions?: string[];
  onSelectTag?: (tag: string) => void;
  renderBaseBlock?: (
    block: DocBlock,
    onUpdateYaml: (nextYaml: string) => void
  ) => React.ReactNode;
  renderQueryBlock?: (
    block: DocBlock,
    onUpdateQuery: (nextQuery: string) => void
  ) => React.ReactNode;
  renderCalloutContent?: (
    block: DocBlock,
    onUpdateContent: (nextContent: string) => void
  ) => React.ReactNode;
  renderEmbeddedBase?: (target: string) => React.ReactNode;
}

interface SlashCommandOption {
  type: DocBlockType | 'ai' | 'link';
  label: string;
  shortLabel: string;
  shortcut: string;
  hint: string;
  keywords?: string;
  icon: React.ReactNode;
}

const BLOCK_TYPE_OPTIONS: SlashCommandOption[] = [
  {
    type: 'ai',
    label: 'Ask Gemini AI',
    shortLabel: 'Gemini AI',
    shortcut: '/ai',
    hint: 'Draft, rewrite, summarize, or extract to-dos',
    keywords: 'ai gemini ask write summarize rewrite todo',
    icon: <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />,
  },
  {
    type: 'paragraph',
    label: 'Text',
    shortLabel: 'Text',
    shortcut: '⌘⌥0',
    hint: 'Plain paragraph text',
    icon: <Type className="h-3.5 w-3.5" />,
  },
  {
    type: 'h1',
    label: 'Heading 1',
    shortLabel: 'H1',
    shortcut: '#',
    hint: 'Type # + space',
    icon: <Heading1 className="h-3.5 w-3.5" />,
  },
  {
    type: 'h2',
    label: 'Heading 2',
    shortLabel: 'H2',
    shortcut: '##',
    hint: 'Type ## + space',
    icon: <Heading2 className="h-3.5 w-3.5" />,
  },
  {
    type: 'h3',
    label: 'Heading 3',
    shortLabel: 'H3',
    shortcut: '###',
    hint: 'Type ### + space',
    icon: <Heading3 className="h-3.5 w-3.5" />,
  },
  {
    type: 'todo',
    label: 'To-do list',
    shortLabel: 'To-do',
    shortcut: '[]',
    hint: 'Type [] + space',
    icon: <SquareCheck className="h-3.5 w-3.5" />,
  },
  {
    type: 'bullet',
    label: 'Bulleted list',
    shortLabel: 'Bullet',
    shortcut: '-',
    hint: 'Type - + space',
    icon: <List className="h-3.5 w-3.5" />,
  },
  {
    type: 'numbered',
    label: 'Numbered list',
    shortLabel: '1. List',
    shortcut: '1.',
    hint: 'Type 1. + space',
    icon: <ListOrdered className="h-3.5 w-3.5" />,
  },
  {
    type: 'quote',
    label: 'Quote',
    shortLabel: 'Quote',
    shortcut: '>',
    hint: 'Type > + space',
    icon: <Quote className="h-3.5 w-3.5" />,
  },
  {
    type: 'callout',
    label: 'Callout',
    shortLabel: 'Callout',
    shortcut: '!',
    hint: 'Type ! + space',
    icon: <Info className="h-3.5 w-3.5" />,
  },
  {
    type: 'code',
    label: 'Code block',
    shortLabel: 'Code',
    shortcut: '```',
    hint: 'Type ``` + space',
    icon: <Code2 className="h-3.5 w-3.5" />,
  },
  {
    type: 'divider',
    label: 'Divider',
    shortLabel: 'Divider',
    shortcut: '---',
    hint: 'Type ---',
    icon: <Minus className="h-3.5 w-3.5" />,
  },
  {
    type: 'table',
    label: 'Table',
    shortLabel: 'Table',
    shortcut: '/table',
    hint: 'Editable Markdown table',
    icon: <Table2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
  },
  {
    type: 'link',
    label: 'Link file or note',
    shortLabel: 'Link',
    shortcut: '[[',
    hint: 'Link to a note, project, doc, or file',
    icon: <Link2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />,
  },
  {
    type: 'base',
    label: 'Obsidian Base',
    shortLabel: 'Base',
    shortcut: '/base',
    hint: 'Embedded live database table / cards',
    keywords: 'base database table cards obsidian',
    icon: <Database className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
  },
  {
    type: 'page',
    label: 'Page (Sub-document)',
    shortLabel: 'Page',
    shortcut: '/page',
    hint: 'Nested Google Doc inside this page',
    icon: <FilePlus2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />,
  },
];

export const BlockEditor: React.FC<BlockEditorProps> = ({
  blocks,
  onChange,
  compact = false,
  documentTitle,
  onCreateSubPage,
  onOpenPageDoc,
  linkedPages,
  tagSuggestions = [],
  onSelectTag,
  renderBaseBlock,
  renderQueryBlock,
  renderCalloutContent,
  renderEmbeddedBase,
}) => {
  const wikiLinks = useWikiLinks();
  const [customTagColors, setCustomTagColors] = useState<Record<string, TaskTagColorKey>>(
    () => loadCustomTagColors()
  );
  const [slashBlockId, setSlashBlockId] = useState<string | null>(null);
  const [slashFilter, setSlashFilter] = useState('');
  const [slashIndex, setSlashIndex] = useState(0);
  const [wikiBlockId, setWikiBlockId] = useState<string | null>(null);
  const [wikiFilter, setWikiFilter] = useState('');
  const [wikiIndex, setWikiIndex] = useState(0);
  const [tagBlockId, setTagBlockId] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState('');
  const [tagIndex, setTagIndex] = useState(0);
  const [menuBlockId, setMenuBlockId] = useState<string | null>(null);
  const [aiBlockId, setAiBlockId] = useState<string | null>(null);
  const [turnIntoOpen, setTurnIntoOpen] = useState(false);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(
    blocks[0]?.id || null
  );
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [focusBlockId, setFocusBlockId] = useState<string | null>(null);
  const [draggedBlockId, setDraggedBlockId] = useState<string | null>(null);
  const [dragOverBlockId, setDragOverBlockId] = useState<string | null>(null);
  const [subPagePrompt, setSubPagePrompt] = useState<{
    title: string;
    replaceBlockId?: string;
  } | null>(null);
  const inputRefs = useRef<
    Record<string, HTMLTextAreaElement | HTMLInputElement | null>
  >({});

  useEffect(() => {
    if (focusBlockId && inputRefs.current[focusBlockId]) {
      const el = inputRefs.current[focusBlockId];
      el?.focus();
      setActiveBlockId(focusBlockId);
      setFocusBlockId(null);
    }
  }, [focusBlockId, blocks]);

  useEffect(() => {
    if (!activeBlockId || !blocks.some((b) => b.id === activeBlockId)) {
      setActiveBlockId(blocks[0]?.id || null);
    }
  }, [blocks, activeBlockId]);

  // Sync custom tag colors when updated in Obsidian / Tasks
  useEffect(() => {
    const onTagColorsUpdated = () => {
      setCustomTagColors(loadCustomTagColors());
    };
    window.addEventListener('folio-tag-colors-updated', onTagColorsUpdated);
    return () => window.removeEventListener('folio-tag-colors-updated', onTagColorsUpdated);
  }, []);

  // Close block action menu when clicking outside
  useEffect(() => {
    if (!menuBlockId) return;
    const handleOutsideClick = () => {
      setMenuBlockId(null);
      setTurnIntoOpen(false);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [menuBlockId]);

  const autoResize = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  const availableOptions = BLOCK_TYPE_OPTIONS.filter(
    (opt) =>
      (opt.type !== 'page' || Boolean(onCreateSubPage)) &&
      (opt.type !== 'base' || Boolean(renderBaseBlock))
  );

  const filteredSlashOptions = availableOptions.filter((opt) => {
    const q = slashFilter.toLowerCase();
    return (
      opt.label.toLowerCase().includes(q) ||
      opt.shortLabel.toLowerCase().includes(q) ||
      opt.type.toLowerCase().includes(q) ||
      opt.shortcut.toLowerCase().includes(q) ||
      (opt.keywords ? opt.keywords.toLowerCase().includes(q) : false)
    );
  });

  const filteredWikiSuggestions: WikiLinkSuggestion[] = React.useMemo(() => {
    const list = wikiLinks?.suggestions || [];
    const q = wikiFilter.trim().toLowerCase();
    if (!q) return list.slice(0, 10);
    return list
      .filter(
        (s) =>
          s.label.toLowerCase().includes(q) ||
          s.target.toLowerCase().includes(q) ||
          (s.subtitle ? s.subtitle.toLowerCase().includes(q) : false)
      )
      .slice(0, 10);
  }, [wikiLinks?.suggestions, wikiFilter]);

  const insertWikiSuggestion = (block: DocBlock, suggestion: WikiLinkSuggestion) => {
    const replaced = block.content.replace(
      /\[\[([^\[\]\n]*)$/,
      `[[${suggestion.target}]]`
    );
    updateBlock(block.id, { content: replaced });
    setWikiBlockId(null);
    setWikiFilter('');
    setFocusBlockId(block.id);
  };

  const filteredTagSuggestions = React.useMemo(() => {
    if (tagSuggestions.length === 0) return [];
    const q = tagFilter.trim().toLowerCase();
    if (!q) return tagSuggestions.slice(0, 10);
    return tagSuggestions
      .filter((t) => t.toLowerCase().includes(q))
      .slice(0, 10);
  }, [tagSuggestions, tagFilter]);

  const insertTagSuggestion = (block: DocBlock, tag: string) => {
    const replaced = block.content.replace(
      /(^|[\s(])#[A-Za-z0-9_/-]*$/,
      `$1#${tag} `
    );
    updateBlock(block.id, { content: replaced });
    setTagBlockId(null);
    setTagFilter('');
    setFocusBlockId(block.id);
  };

  const updateBlock = (id: string, patch: Partial<DocBlock>) => {
    onChange(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const addBlockAfter = (
    afterId: string,
    type: DocBlockType = 'paragraph',
    openSlash = false
  ) => {
    const idx = blocks.findIndex((b) => b.id === afterId);
    const nextBlock: DocBlock = {
      id: uid('blk'),
      type,
      content: openSlash ? '/' : '',
      checked: type === 'todo' ? false : undefined,
    };
    const next = [...blocks];
    next.splice(idx + 1, 0, nextBlock);
    onChange(next);
    setFocusBlockId(nextBlock.id);
    if (openSlash) {
      setSlashBlockId(nextBlock.id);
      setSlashFilter('');
      setSlashIndex(0);
    }
  };

  const duplicateBlock = (id: string) => {
    const idx = blocks.findIndex((b) => b.id === id);
    if (idx === -1) return;
    const source = blocks[idx];
    const copy: DocBlock = {
      ...source,
      id: uid('blk'),
    };
    const next = [...blocks];
    next.splice(idx + 1, 0, copy);
    onChange(next);
    setFocusBlockId(copy.id);
    setMenuBlockId(null);
  };

  const removeBlock = (id: string) => {
    setMenuBlockId(null);
    if (blocks.length <= 1) {
      const resetId = blocks[0]?.id || uid('blk');
      onChange([{ id: resetId, type: 'paragraph', content: '' }]);
      setActiveBlockId(resetId);
      return;
    }
    const idx = blocks.findIndex((b) => b.id === id);
    const prevBlock = blocks[idx - 1] || blocks[idx + 1];
    onChange(blocks.filter((b) => b.id !== id));
    if (prevBlock) {
      setFocusBlockId(prevBlock.id);
    }
  };

  const moveBlock = (id: string, direction: -1 | 1) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= blocks.length) return;
    const next = [...blocks];
    const [item] = next.splice(idx, 1);
    next.splice(targetIdx, 0, item);
    onChange(next);
    setFocusBlockId(id);
    setMenuBlockId(null);
  };

  const handleDropReorder = (targetId: string) => {
    if (!draggedBlockId || draggedBlockId === targetId) {
      setDraggedBlockId(null);
      setDragOverBlockId(null);
      return;
    }
    const fromIdx = blocks.findIndex((b) => b.id === draggedBlockId);
    const toIdx = blocks.findIndex((b) => b.id === targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedBlockId(null);
      setDragOverBlockId(null);
      return;
    }
    const next = [...blocks];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onChange(next);
    setDraggedBlockId(null);
    setDragOverBlockId(null);
  };

  const convertBlockType = (
    blockId: string,
    type: DocBlockType | 'ai' | 'link',
    cleanSlash = false
  ) => {
    const current = blocks.find((b) => b.id === blockId);
    if (!current) return;
    const content = cleanSlash
      ? current.content.replace(/\/[^\s]*$/, '').trimStart()
      : current.content;

    if (type === 'link') {
      const nextContent = current.content.replace(/\/[^\s]*$/, '') + '[[';
      updateBlock(blockId, { content: nextContent });
      setSlashBlockId(null);
      setSlashFilter('');
      setMenuBlockId(null);
      setTurnIntoOpen(false);
      setWikiBlockId(blockId);
      setWikiFilter('');
      setWikiIndex(0);
      setFocusBlockId(blockId);
      return;
    }

    if (type === 'table') {
      let tableContent = STARTER_MARKDOWN_TABLE;
      const trimmed = content.trim();
      if (trimmed) {
        if (trimmed.includes('|')) {
          const parsed = parseMarkdownTable(trimmed);
          tableContent = serializeMarkdownTable(parsed.headers, parsed.rows);
        } else {
          tableContent = serializeMarkdownTable([trimmed, 'Column 2'], [['', '']]);
        }
      }
      updateBlock(blockId, { type: 'table', content: tableContent });
      setSlashBlockId(null);
      setSlashFilter('');
      setMenuBlockId(null);
      setTurnIntoOpen(false);
      return;
    }

    if (type === 'base') {
      const baseContent =
        content.trim() ||
        `views:\n  - type: table\n    name: Database\n    order:\n      - file.name\n      - file.folder\n      - file.tags\n      - file.mtime`;
      updateBlock(blockId, { type: 'base', content: baseContent });
      setSlashBlockId(null);
      setSlashFilter('');
      setMenuBlockId(null);
      setTurnIntoOpen(false);
      return;
    }

    if (type === 'ai') {
      if (cleanSlash) {
        updateBlock(blockId, { content });
      }
      setSlashBlockId(null);
      setSlashFilter('');
      setMenuBlockId(null);
      setTurnIntoOpen(false);
      setAiBlockId(blockId);
      return;
    }

    if (type === 'page') {
      setSlashBlockId(null);
      setSlashFilter('');
      setMenuBlockId(null);
      setTurnIntoOpen(false);
      if (onCreateSubPage) {
        if (cleanSlash) {
          updateBlock(blockId, { content });
        }
        setSubPagePrompt({
          title: content.trim(),
          replaceBlockId: cleanSlash && !content.trim() ? blockId : undefined,
        });
      }
      return;
    }

    if (type === 'divider') {
      updateBlock(blockId, { type: 'divider', content: '' });
      setSlashBlockId(null);
      setSlashFilter('');
      setMenuBlockId(null);
      setTurnIntoOpen(false);
      addBlockAfter(blockId, 'paragraph');
      return;
    }

    updateBlock(blockId, {
      type,
      content,
      checked: type === 'todo' ? current.checked ?? false : undefined,
    });
    setSlashBlockId(null);
    setSlashFilter('');
    setMenuBlockId(null);
    setTurnIntoOpen(false);
    setFocusBlockId(blockId);
  };

  const handlePlusClick = (block: DocBlock) => {
    // Notion behavior: if current block is an empty paragraph, open slash menu right here; otherwise insert block below & open slash menu
    if (block.type === 'paragraph' && block.content.trim() === '') {
      updateBlock(block.id, { content: '/' });
      setSlashBlockId(block.id);
      setSlashFilter('');
      setSlashIndex(0);
      setFocusBlockId(block.id);
    } else {
      addBlockAfter(block.id, 'paragraph', true);
    }
  };

  const handleContentChange = (block: DocBlock, val: string) => {
    if (/^```base\s+/i.test(val) && block.type === 'paragraph' && renderBaseBlock) {
      convertBlockType(block.id, 'base', false);
      return;
    }

    // Notion live Markdown shortcuts at start of block
    const prefixShortcuts: Array<[RegExp, DocBlockType, boolean?]> = [
      [/^# (.*)$/, 'h1'],
      [/^## (.*)$/, 'h2'],
      [/^### (.*)$/, 'h3'],
      [/^[-*+] (.*)$/, 'bullet'],
      [/^1\. (.*)$/, 'numbered'],
      [/^\[\] (.*)$/, 'todo', false],
      [/^\[ \] (.*)$/, 'todo', false],
      [/^\[x\] (.*)$/i, 'todo', true],
      [/^> (.*)$/, 'quote'],
      [/^" (.*)$/, 'quote'],
      [/^! (.*)$/, 'callout'],
      [/^``` ?(.*)$/, 'code'],
    ];

    for (const [pattern, targetType, checkedState] of prefixShortcuts) {
      const match = val.match(pattern);
      if (match && (block.type === 'paragraph' || block.type !== targetType)) {
        updateBlock(block.id, {
          type: targetType,
          content: match[1] || '',
          checked:
            targetType === 'todo'
              ? checkedState ?? false
              : undefined,
        });
        setSlashBlockId(null);
        setSlashFilter('');
        return;
      }
    }

    // Notion divider shortcut: typing --- or *** at start of line
    if ((val === '---' || val === '***') && block.type === 'paragraph') {
      convertBlockType(block.id, 'divider', false);
      return;
    }

    // Auto-convert pasted GFM Markdown pipe table
    if (block.type === 'paragraph' && val.includes('\n')) {
      const nonEmptyLines = val
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (
        nonEmptyLines.length >= 2 &&
        isMarkdownTableRow(nonEmptyLines[0]) &&
        isMarkdownTableSeparator(nonEmptyLines[1])
      ) {
        const parsed = parseMarkdownTable(val);
        updateBlock(block.id, {
          type: 'table',
          content: serializeMarkdownTable(parsed.headers, parsed.rows),
        });
        return;
      }
    }

    updateBlock(block.id, { content: val });

    // Slash command trigger
    const slashMatch = val.match(/(?:^|\s)\/([^\s]*)$/);
    if (slashMatch) {
      setSlashBlockId(block.id);
      setSlashFilter(slashMatch[1] || '');
      setSlashIndex(0);
    } else if (slashBlockId === block.id) {
      setSlashBlockId(null);
      setSlashFilter('');
    }

    // Wikilink [[ trigger
    const wikiMatch = val.match(/\[\[([^\[\]\n]*)$/);
    if (wikiMatch) {
      setWikiBlockId(block.id);
      setWikiFilter(wikiMatch[1] || '');
      setWikiIndex(0);
    } else if (wikiBlockId === block.id) {
      setWikiBlockId(null);
      setWikiFilter('');
    }

    // Inline #tag trigger (only when tagSuggestions provided and not typing heading)
    const tagMatch =
      tagSuggestions.length > 0 && block.type !== 'code'
        ? val.match(/(?:^|[\s(])#([A-Za-z0-9_/-]*)$/)
        : null;
    if (tagMatch) {
      setTagBlockId(block.id);
      setTagFilter(tagMatch[1] || '');
      setTagIndex(0);
    } else if (tagBlockId === block.id) {
      setTagBlockId(null);
      setTagFilter('');
    }
  };

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    block: DocBlock,
    index: number
  ) => {
    const isMod = e.metaKey || e.ctrlKey;

    // 1. Slash menu keyboard navigation
    if (slashBlockId === block.id && filteredSlashOptions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % filteredSlashOptions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashIndex(
          (i) =>
            (i - 1 + filteredSlashOptions.length) % filteredSlashOptions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        convertBlockType(block.id, filteredSlashOptions[slashIndex].type, true);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashBlockId(null);
        setSlashFilter('');
        return;
      }
    }

    // 1b. Wikilink [[ autocomplete keyboard navigation
    if (wikiBlockId === block.id && filteredWikiSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setWikiIndex((i) => (i + 1) % filteredWikiSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setWikiIndex(
          (i) =>
            (i - 1 + filteredWikiSuggestions.length) %
            filteredWikiSuggestions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertWikiSuggestion(block, filteredWikiSuggestions[wikiIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setWikiBlockId(null);
        setWikiFilter('');
        return;
      }
    }

    // 1c. Tag # autocomplete keyboard navigation
    if (tagBlockId === block.id && filteredTagSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setTagIndex((i) => (i + 1) % filteredTagSuggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setTagIndex(
          (i) =>
            (i - 1 + filteredTagSuggestions.length) %
            filteredTagSuggestions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertTagSuggestion(block, filteredTagSuggestions[tagIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setTagBlockId(null);
        setTagFilter('');
        return;
      }
    }

    // 2. Notion keyboard shortcuts: Cmd/Ctrl + Alt + 0..9 (or Cmd/Ctrl + Shift + 4..8)
    if (isMod && (e.altKey || e.shiftKey)) {
      if (e.altKey && e.key === '0') {
        e.preventDefault();
        convertBlockType(block.id, 'paragraph');
        return;
      }
      if (e.altKey && e.key === '1') {
        e.preventDefault();
        convertBlockType(block.id, 'h1');
        return;
      }
      if (e.altKey && e.key === '2') {
        e.preventDefault();
        convertBlockType(block.id, 'h2');
        return;
      }
      if (e.altKey && e.key === '3') {
        e.preventDefault();
        convertBlockType(block.id, 'h3');
        return;
      }
      if ((e.altKey || e.shiftKey) && (e.key === '4' || e.code === 'Digit4')) {
        e.preventDefault();
        convertBlockType(block.id, 'todo');
        return;
      }
      if ((e.altKey || e.shiftKey) && (e.key === '5' || e.code === 'Digit5')) {
        e.preventDefault();
        convertBlockType(block.id, 'bullet');
        return;
      }
      if ((e.altKey || e.shiftKey) && (e.key === '6' || e.code === 'Digit6')) {
        e.preventDefault();
        convertBlockType(block.id, 'numbered');
        return;
      }
      if ((e.altKey || e.shiftKey) && (e.key === '7' || e.code === 'Digit7')) {
        e.preventDefault();
        convertBlockType(block.id, 'quote');
        return;
      }
      if ((e.altKey || e.shiftKey) && (e.key === '8' || e.code === 'Digit8')) {
        e.preventDefault();
        convertBlockType(block.id, 'code');
        return;
      }
      if (e.altKey && e.key === '9' && onCreateSubPage) {
        e.preventDefault();
        convertBlockType(block.id, 'page');
        return;
      }
      if (e.shiftKey && e.key === 'ArrowUp') {
        e.preventDefault();
        moveBlock(block.id, -1);
        return;
      }
      if (e.shiftKey && e.key === 'ArrowDown') {
        e.preventDefault();
        moveBlock(block.id, 1);
        return;
      }
    }

    // 3. Cmd/Ctrl + D to duplicate block
    if (isMod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      duplicateBlock(block.id);
      return;
    }

    // 4. Cmd/Ctrl + Enter to toggle To-do check state
    if (isMod && e.key === 'Enter') {
      e.preventDefault();
      if (block.type === 'todo') {
        updateBlock(block.id, { checked: !block.checked });
      } else {
        addBlockAfter(block.id, 'paragraph');
      }
      return;
    }

    // 5. Enter to create next block (or exit list on empty item)
    if (e.key === 'Enter' && !e.shiftKey && block.type !== 'code') {
      e.preventDefault();
      const continueType: DocBlockType =
        block.type === 'todo' ||
        block.type === 'bullet' ||
        block.type === 'numbered'
          ? block.type
          : 'paragraph';
      if (
        (block.type === 'todo' ||
          block.type === 'bullet' ||
          block.type === 'numbered' ||
          block.type === 'quote' ||
          block.type === 'callout') &&
        block.content.trim() === ''
      ) {
        updateBlock(block.id, { type: 'paragraph', checked: undefined });
      } else {
        addBlockAfter(block.id, continueType);
      }
      return;
    }

    // 6. Backspace at start of empty block
    if (e.key === 'Backspace' && block.content === '') {
      e.preventDefault();
      if (block.type !== 'paragraph') {
        updateBlock(block.id, { type: 'paragraph', checked: undefined });
      } else {
        removeBlock(block.id);
      }
      return;
    }

    // 7. Up/Down arrow navigation across blocks
    if (
      e.key === 'ArrowUp' &&
      !e.shiftKey &&
      !isMod &&
      e.currentTarget.selectionStart === 0 &&
      index > 0
    ) {
      const prev = blocks[index - 1];
      if (prev && prev.type !== 'divider' && prev.type !== 'page') {
        e.preventDefault();
        setFocusBlockId(prev.id);
      }
    } else if (
      e.key === 'ArrowDown' &&
      !e.shiftKey &&
      !isMod &&
      e.currentTarget.selectionStart === block.content.length &&
      index < blocks.length - 1
    ) {
      const next = blocks[index + 1];
      if (next && next.type !== 'divider' && next.type !== 'page') {
        e.preventDefault();
        setFocusBlockId(next.id);
      }
    }
  };

  let numberedCounter = 0;

  return (
    <div className="space-y-1">
      {/* Notion Block Canvas */}
      <div className="space-y-0.5">
        {blocks.map((block, index) => {
          if (block.type === 'numbered') {
            numberedCounter += 1;
          } else {
            numberedCounter = 0;
          }

          const isSlashOpen = slashBlockId === block.id;
          const isMenuOpen = menuBlockId === block.id;
          const isDragOver = dragOverBlockId === block.id;

          const baseInputClass =
            'w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-neutral-400/80 dark:placeholder:text-neutral-600';

          const typeSpecificClass =
            block.type === 'h1'
              ? 'font-display text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-50 pt-3 pb-1'
              : block.type === 'h2'
              ? 'font-display text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 pt-2.5 pb-0.5'
              : block.type === 'h3'
              ? 'font-display text-base font-semibold text-neutral-900 dark:text-neutral-100 pt-1.5'
              : block.type === 'quote'
              ? 'italic text-[15px] leading-relaxed text-neutral-700 dark:text-neutral-300'
              : block.type === 'code'
              ? 'font-mono text-[13px] leading-relaxed text-neutral-800 dark:text-neutral-200'
              : 'text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-200';

          return (
            <motion.div
              key={block.id}
              data-block-id={block.id}
              layout="position"
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              onDragOver={(e) => {
                e.preventDefault();
                if (draggedBlockId && draggedBlockId !== block.id) {
                  setDragOverBlockId(block.id);
                }
              }}
              onDragLeave={() => {
                if (dragOverBlockId === block.id) {
                  setDragOverBlockId(null);
                }
              }}
              onDrop={() => handleDropReorder(block.id)}
              className={`group relative flex items-start rounded-md transition-colors ${
                isDragOver
                  ? 'bg-blue-50/50 dark:bg-blue-950/20'
                  : ''
              }`}
            >
              {/* True Notion Left Gutter: ONLY [+] and [⋮⋮] Six-Dot Grip Handle in negative left margin */}
              <div
                className={`absolute -left-11 top-1 flex w-10 select-none items-center justify-end gap-0.5 pr-1 transition-opacity duration-150 ${
                  isMenuOpen
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handlePlusClick(block)}
                  className="flex h-6 w-5 items-center justify-center rounded text-neutral-400 transition-colors hover:bg-neutral-200/70 hover:text-neutral-700 dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                  title="Click to add block below"
                  aria-label="Add block"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>

                <div
                  className="relative"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    draggable
                    onDragStart={() => setDraggedBlockId(block.id)}
                    onDragEnd={() => {
                      setDraggedBlockId(null);
                      setDragOverBlockId(null);
                    }}
                    onClick={() => {
                      setTurnIntoOpen(false);
                      setMenuBlockId((curr) =>
                        curr === block.id ? null : block.id
                      );
                    }}
                    className="flex h-6 w-5 cursor-grab items-center justify-center rounded text-neutral-400 transition-colors hover:bg-neutral-200/70 hover:text-neutral-700 active:cursor-grabbing dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                    title="Drag to move · Click to open menu"
                    aria-label="Block actions menu"
                  >
                    <GripVertical className="h-3.5 w-3.5" />
                  </button>

                  {/* Notion Six-Dot (⋮⋮) Action Popover */}
                  <AnimatePresence>
                    {isMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: -4, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.97 }}
                        transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute left-0 top-full z-40 mt-1 w-56 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                      >
                        {/* Ask Gemini AI Trigger */}
                        <button
                          type="button"
                          onClick={() => {
                            setMenuBlockId(null);
                            setTurnIntoOpen(false);
                            setAiBlockId(block.id);
                          }}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
                        >
                          <span className="flex items-center gap-2">
                            <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                            <span>Ask Gemini AI</span>
                          </span>
                          <span className="font-mono text-[10px] text-blue-500/80 dark:text-blue-400/80">
                            /ai
                          </span>
                        </button>

                        <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />

                        {/* Turn Into Sub-Menu Trigger */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setTurnIntoOpen((prev) => !prev)}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                          >
                            <span className="flex items-center gap-2">
                              <Type className="h-3.5 w-3.5 text-neutral-400" />
                              <span>Turn into</span>
                            </span>
                            <ChevronRight
                              className={`h-3.5 w-3.5 text-neutral-400 transition-transform ${
                                turnIntoOpen ? 'rotate-90' : ''
                              }`}
                            />
                          </button>

                          {turnIntoOpen && (
                            <div className="mt-1 space-y-0.5 border-l border-neutral-200 pl-2 dark:border-neutral-700">
                              {availableOptions
                                .filter(
                                  (opt): opt is SlashCommandOption & { type: DocBlockType } =>
                                    opt.type !== 'page' &&
                                    opt.type !== 'ai' &&
                                    opt.type !== 'link'
                                )
                                .map((opt) => (
                                  <button
                                    key={opt.type}
                                    type="button"
                                    onClick={() =>
                                      convertBlockType(block.id, opt.type, false)
                                    }
                                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors ${
                                      block.type === opt.type
                                        ? 'bg-neutral-100 font-medium text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                                        : 'text-neutral-600 hover:bg-neutral-50 dark:text-neutral-300 dark:hover:bg-neutral-800/60'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2">
                                      <span className="text-neutral-400">
                                        {opt.icon}
                                      </span>
                                      <span>{opt.label}</span>
                                    </span>
                                    <span className="font-mono text-[10px] text-neutral-400">
                                      {opt.shortcut}
                                    </span>
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>

                        {onCreateSubPage && (
                          <button
                            type="button"
                            onClick={() =>
                              convertBlockType(block.id, 'page', false)
                            }
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                          >
                            <span className="flex items-center gap-2">
                              <FilePlus2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                              <span>Turn into Sub-Page</span>
                            </span>
                            <span className="font-mono text-[10px] text-neutral-400">
                              ⌘⌥9
                            </span>
                          </button>
                        )}

                        <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />

                        <button
                          type="button"
                          onClick={() => duplicateBlock(block.id)}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                        >
                          <span className="flex items-center gap-2">
                            <Copy className="h-3.5 w-3.5 text-neutral-400" />
                            <span>Duplicate</span>
                          </span>
                          <span className="font-mono text-[10px] text-neutral-400">
                            ⌘D
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => moveBlock(block.id, -1)}
                          disabled={index === 0}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-35 dark:text-neutral-200 dark:hover:bg-neutral-800"
                        >
                          <span className="flex items-center gap-2">
                            <ArrowUp className="h-3.5 w-3.5 text-neutral-400" />
                            <span>Move up</span>
                          </span>
                          <span className="font-mono text-[10px] text-neutral-400">
                            ⌘⇧↑
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => moveBlock(block.id, 1)}
                          disabled={index === blocks.length - 1}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-100 disabled:opacity-35 dark:text-neutral-200 dark:hover:bg-neutral-800"
                        >
                          <span className="flex items-center gap-2">
                            <ArrowDown className="h-3.5 w-3.5 text-neutral-400" />
                            <span>Move down</span>
                          </span>
                          <span className="font-mono text-[10px] text-neutral-400">
                            ⌘⇧↓
                          </span>
                        </button>

                        <div className="my-1 border-t border-neutral-100 dark:border-neutral-800" />

                        <button
                          type="button"
                          onClick={() => removeBlock(block.id)}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                        >
                          <span className="flex items-center gap-2">
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </span>
                          <span className="font-mono text-[10px] opacity-75">
                            Del
                          </span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Block Content */}
              <div className="relative min-w-0 flex-1">
                {block.type === 'base' ||
                (block.type === 'code' &&
                  Boolean(renderBaseBlock) &&
                  /^views:\s*$/m.test(block.content) &&
                  /^\s*-\s*type:\s*(?:table|cards|card|gallery|list|board|kanban)\b/m.test(
                    block.content
                  )) ? (
                  renderBaseBlock ? (
                    <div
                      className="my-2 rounded-xl border border-neutral-200 bg-neutral-50/40 p-3.5 dark:border-neutral-800 dark:bg-[#1E1E1C]"
                      onFocus={() => setActiveBlockId(block.id)}
                    >
                      {renderBaseBlock(block, (nextYaml) =>
                        updateBlock(block.id, { content: nextYaml })
                      )}
                    </div>
                  ) : (
                    <div className="my-1 rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-neutral-800 dark:bg-[#141413]">
                      <textarea
                        value={block.content}
                        rows={Math.max(4, block.content.split('\n').length)}
                        onChange={(e) => updateBlock(block.id, { content: e.target.value })}
                        className="w-full resize-y bg-transparent font-mono text-xs text-neutral-800 outline-none dark:text-neutral-200"
                      />
                    </div>
                  )
                ) : block.type === 'query' ? (
                  renderQueryBlock ? (
                    <div
                      className="my-2 rounded-xl border border-neutral-200 bg-neutral-50/40 p-3.5 dark:border-neutral-800 dark:bg-[#1E1E1C]"
                      onFocus={() => setActiveBlockId(block.id)}
                    >
                      {renderQueryBlock(block, (nextQuery) =>
                        updateBlock(block.id, { content: nextQuery })
                      )}
                    </div>
                  ) : (
                    <div className="my-1 rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-neutral-800 dark:bg-[#141413]">
                      <textarea
                        value={block.content}
                        rows={Math.max(2, block.content.split('\n').length)}
                        onChange={(e) => updateBlock(block.id, { content: e.target.value })}
                        className="w-full resize-y bg-transparent font-mono text-xs text-neutral-800 outline-none dark:text-neutral-200"
                      />
                    </div>
                  )
                ) : block.type === 'callout' &&
                  renderCalloutContent &&
                  (Boolean(block.calloutTag) ||
                    /```(?:base|query)/i.test(block.content) ||
                    /!\[\[[^\[\]\n]+\.base/i.test(block.content)) ? (
                  renderCalloutContent(block, (nextContent) =>
                    updateBlock(block.id, { content: nextContent })
                  )
                ) : block.type === 'table' ? (
                  (() => {
                    const parsed = parseMarkdownTable(block.content);
                    const commitTable = (nextHeaders: string[], nextRows: string[][]) => {
                      updateBlock(block.id, {
                        content: serializeMarkdownTable(nextHeaders, nextRows),
                      });
                    };
                    const handleHeaderChange = (colIdx: number, val: string) => {
                      const nextHeaders = parsed.headers.map((h, i) =>
                        i === colIdx ? val : h
                      );
                      commitTable(nextHeaders, parsed.rows);
                    };
                    const handleCellChange = (
                      rowIdx: number,
                      colIdx: number,
                      val: string
                    ) => {
                      const nextRows = parsed.rows.map((r, ri) =>
                        ri === rowIdx ? r.map((c, ci) => (ci === colIdx ? val : c)) : r
                      );
                      commitTable(parsed.headers, nextRows);
                    };
                    const handleAddRow = () => {
                      const emptyRow = Array.from(
                        { length: parsed.headers.length },
                        () => ''
                      );
                      commitTable(parsed.headers, [...parsed.rows, emptyRow]);
                    };
                    const handleDeleteRow = (rowIdx: number) => {
                      const nextRows = parsed.rows.filter((_, ri) => ri !== rowIdx);
                      commitTable(parsed.headers, nextRows);
                    };
                    const handleAddColumn = () => {
                      const nextHeaders = [
                        ...parsed.headers,
                        `Column ${parsed.headers.length + 1}`,
                      ];
                      const nextRows = parsed.rows.map((r) => [...r, '']);
                      commitTable(nextHeaders, nextRows);
                    };
                    const handleDeleteColumn = (colIdx: number) => {
                      if (parsed.headers.length <= 1) return;
                      const nextHeaders = parsed.headers.filter((_, ci) => ci !== colIdx);
                      const nextRows = parsed.rows.map((r) =>
                        r.filter((_, ci) => ci !== colIdx)
                      );
                      commitTable(nextHeaders, nextRows);
                    };

                    return (
                      <div
                        className="my-1.5 overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#191918]"
                        onFocus={() => setActiveBlockId(block.id)}
                      >
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-left text-sm">
                            <thead>
                              <tr className="border-b border-neutral-200 bg-[#F8F8F7] dark:border-neutral-800 dark:bg-[#20201E]">
                                {parsed.headers.map((header, colIdx) => (
                                  <th
                                    key={colIdx}
                                    className="group/col relative min-w-[120px] border-r border-neutral-200 p-0 last:border-r-0 dark:border-neutral-800"
                                  >
                                    <div className="flex items-center">
                                      <input
                                        type="text"
                                        value={header}
                                        onChange={(e) =>
                                          handleHeaderChange(colIdx, e.target.value)
                                        }
                                        placeholder={`Column ${colIdx + 1}`}
                                        className="w-full bg-transparent px-3 py-2 text-xs font-semibold text-[#191918] outline-none placeholder:text-neutral-400 focus:bg-blue-50/40 dark:text-[#EDEDEC] dark:placeholder:text-neutral-600 dark:focus:bg-blue-950/20"
                                      />
                                      {parsed.headers.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteColumn(colIdx)}
                                          title="Remove column"
                                          aria-label="Remove column"
                                          className="mr-1 rounded p-0.5 text-neutral-400 opacity-0 transition-opacity hover:bg-neutral-200 hover:text-red-500 group-hover/col:opacity-100 dark:hover:bg-neutral-700"
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  </th>
                                ))}
                                <th className="w-8 bg-[#F8F8F7] p-0 dark:bg-[#20201E]" />
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                              {parsed.rows.map((row, rowIdx) => (
                                <tr
                                  key={rowIdx}
                                  className="group/row transition-colors hover:bg-neutral-50/70 dark:hover:bg-neutral-900/40"
                                >
                                  {parsed.headers.map((_, colIdx) => (
                                    <td
                                      key={colIdx}
                                      className="border-r border-neutral-200 p-0 last:border-r-0 dark:border-neutral-800"
                                    >
                                      <input
                                        type="text"
                                        value={row[colIdx] ?? ''}
                                        onChange={(e) =>
                                          handleCellChange(rowIdx, colIdx, e.target.value)
                                        }
                                        placeholder="—"
                                        className="w-full bg-transparent px-3 py-1.5 text-sm text-[#191918] outline-none placeholder:text-neutral-300 focus:bg-blue-50/40 dark:text-[#EDEDEC] dark:placeholder:text-neutral-700 dark:focus:bg-blue-950/20"
                                      />
                                    </td>
                                  ))}
                                  <td className="w-8 px-1 text-center">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteRow(rowIdx)}
                                      title="Delete row"
                                      aria-label="Delete row"
                                      className="rounded p-1 text-neutral-400 opacity-0 transition-opacity hover:bg-neutral-200 hover:text-red-500 group-hover/row:opacity-100 dark:hover:bg-neutral-800"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <div className="flex items-center gap-2 border-t border-neutral-200 bg-[#F8F8F7]/70 px-2.5 py-1 text-[11px] text-neutral-500 dark:border-neutral-800 dark:bg-[#20201E]/60 dark:text-neutral-400">
                          <button
                            type="button"
                            onClick={handleAddRow}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-neutral-200/70 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                          >
                            <Plus className="h-3 w-3" /> Row
                          </button>
                          <button
                            type="button"
                            onClick={handleAddColumn}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-neutral-200/70 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                          >
                            <Plus className="h-3 w-3" /> Column
                          </button>
                        </div>
                      </div>
                    );
                  })()
                ) : block.type === 'divider' ? (
                  <div className="flex items-center gap-2 py-3">
                    <hr className="flex-1 border-neutral-200 dark:border-neutral-800" />
                  </div>
                ) : block.type === 'page' ? (
                  <div
                    onClick={() => {
                      if (block.docId && onOpenPageDoc) {
                        onOpenPageDoc(block.docId);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (
                        (e.key === 'Enter' || e.key === ' ') &&
                        block.docId &&
                        onOpenPageDoc
                      ) {
                        e.preventDefault();
                        onOpenPageDoc(block.docId);
                      }
                    }}
                    className="my-1 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-[#F8F8F7] px-3.5 py-2 transition-colors hover:border-neutral-300 hover:bg-neutral-100/80 dark:border-neutral-800 dark:bg-[#20201E] dark:hover:border-neutral-700 dark:hover:bg-neutral-800/70"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span className="truncate text-sm font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-4 dark:text-neutral-100 dark:decoration-neutral-700">
                        {(block.docId && linkedPages?.find((page) => page.id === block.docId)?.title) || block.content || 'Untitled Sub-page'}
                      </span>
                      <span className="shrink-0 text-[11px] text-neutral-400">
                        Sub-page
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {block.docId && onOpenPageDoc && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                          <span>Open</span>
                          <ArrowRight className="h-3 w-3" />
                        </span>
                      )}
                      {block.docUrl && (
                        <a
                          href={block.docUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="rounded p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                          title="Open in Google Docs"
                          aria-label="Open sub-page in Google Docs"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`flex items-start gap-2.5 rounded-lg ${
                      block.type === 'callout'
                        ? 'my-1 border border-neutral-200 bg-[#F8F8F7] px-3.5 py-2.5 dark:border-neutral-800 dark:bg-[#20201E]'
                        : block.type === 'code'
                        ? 'my-1 border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 dark:border-neutral-800 dark:bg-[#141413]'
                        : block.type === 'quote'
                        ? 'my-1 border border-neutral-200/80 bg-neutral-50/50 px-3.5 py-2 dark:border-neutral-800 dark:bg-neutral-900/30'
                        : 'py-0.5'
                    }`}
                  >
                    {block.type === 'todo' && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.82 }}
                        onClick={() =>
                          updateBlock(block.id, { checked: !block.checked })
                        }
                        className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          block.checked
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-neutral-300 bg-white hover:border-neutral-400 dark:border-neutral-600 dark:bg-transparent'
                        }`}
                        aria-label="Toggle to-do checkbox"
                      >
                        <AnimatePresence initial={false}>
                          {block.checked && (
                            <motion.span
                              key="check-icon"
                              initial={{ scale: 0.4, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.4, opacity: 0 }}
                              transition={{ duration: 0.12 }}
                            >
                              <Check className="h-3 w-3 stroke-[2.5]" />
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </motion.button>
                    )}

                    {block.type === 'bullet' && (
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-neutral-500 dark:bg-neutral-400" />
                    )}

                    {block.type === 'numbered' && (
                      <span className="mt-0.5 w-5 shrink-0 font-mono text-sm tabular-nums text-neutral-500 dark:text-neutral-400">
                        {numberedCounter}.
                      </span>
                    )}

                    {block.type === 'callout' && (
                      <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                    )}

                    {(() => {
                      const hasInlineLinks =
                        block.type !== 'code' &&
                        (/\[\[[^\[\]\n]+\]\]/.test(block.content) ||
                          /\[[^\]\n]+\]\([^)\s\n]+\)/.test(block.content) ||
                          /(?:^|[\s(])#[A-Za-z][A-Za-z0-9_/-]*/.test(block.content) ||
                          hasInlineMarkdownFormatting(block.content));
                      const isEditingThisBlock = focusedBlockId === block.id;
                      const showLivePreview = hasInlineLinks && !isEditingThisBlock;
                      const segments = hasInlineLinks
                        ? splitInlineWikilinks(block.content)
                        : [];
                      const inlineLinksOnly = segments.filter(
                        (
                          s
                        ): s is Extract<
                          typeof segments[number],
                          { kind: 'wikilink' | 'extlink' }
                        > => s.kind === 'wikilink' || s.kind === 'extlink'
                      );

                      const renderTagElement = (
                        seg: Extract<typeof segments[number], { kind: 'tag' }>,
                        keyIdx: number
                      ) => {
                        const theme = getTaskTagColorTheme(seg.tag, customTagColors);
                        return (
                          <button
                            key={keyIdx}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onSelectTag) {
                                onSelectTag(seg.tag);
                              } else {
                                setFocusBlockId(block.id);
                              }
                            }}
                            title={
                              onSelectTag
                                ? `Filter vault by #${seg.tag}`
                                : `#${seg.tag}`
                            }
                            className={`inline-flex items-center rounded px-1.5 py-0.2 text-[0.9em] font-medium transition-colors ${theme.filterInactiveClass}`}
                          >
                            #{seg.tag}
                          </button>
                        );
                      };

                      const renderExternalLinkElement = (
                        seg: Extract<typeof segments[number], { kind: 'extlink' }>,
                        keyIdx: number
                      ) => (
                        <a
                          key={keyIdx}
                          href={seg.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={seg.href}
                          className="inline-flex items-baseline gap-1 rounded px-1 py-0.2 font-medium text-blue-600 underline decoration-blue-400/60 underline-offset-4 transition-colors hover:bg-blue-50 hover:decoration-blue-600 dark:text-blue-400 dark:hover:bg-blue-950/40"
                        >
                          <ExternalLink className="size-3 shrink-0 self-center opacity-75" aria-hidden="true" />
                          <span>{seg.label}</span>
                        </a>
                      );

                      const renderLinkElement = (
                        seg: Extract<typeof segments[number], { kind: 'wikilink' }>,
                        keyIdx: number
                      ) => {
                        const resolved = wikiLinks?.resolveTarget(seg.target);
                        const exists = resolved?.exists ?? false;
                        const displayLabel = seg.alias || seg.target;
                        const kind = resolved?.kind ?? 'note';
                        const isProject = kind === 'project';
                        const linkClasses = exists
                          ? 'inline-flex items-baseline gap-1 rounded px-1 py-0.2 font-medium text-blue-600 underline decoration-blue-400/60 underline-offset-4 transition-colors hover:bg-blue-50 hover:decoration-blue-600 dark:text-blue-400 dark:hover:bg-blue-950/40'
                          : 'inline-flex items-baseline gap-1 rounded px-1 py-0.2 font-medium text-violet-600 underline decoration-dashed decoration-violet-400/70 underline-offset-4 transition-colors hover:bg-violet-50 dark:text-violet-400 dark:hover:bg-violet-950/40';

                        const tooltip = exists
                          ? isProject
                            ? `Open project "${resolved?.label || seg.target}"`
                            : kind === 'doc'
                            ? `Open document "${resolved?.label || seg.target}"`
                            : kind === 'file'
                            ? `Open file "${resolved?.label || seg.target}"`
                            : `Open "${seg.target}"`
                          : `Create & open "${seg.target}.md"`;

                        const linkIcon =
                          kind === 'project' ? (
                            <FolderKanban className="size-3.5 shrink-0 self-center" aria-hidden="true" />
                          ) : kind === 'file' ? (
                            <HardDrive className="size-3.5 shrink-0 self-center opacity-80" aria-hidden="true" />
                          ) : kind === 'doc' ? (
                            <FileText className="size-3.5 shrink-0 self-center opacity-80" aria-hidden="true" />
                          ) : (
                            <Link2 className="size-3 shrink-0 self-center opacity-75" aria-hidden="true" />
                          );

                        if (resolved?.href && wikiLinks) {
                          return (
                            <a
                              key={keyIdx}
                              href={resolved.href}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!shouldHandleSpaClick(e)) return;
                                e.preventDefault();
                                wikiLinks.openTarget(seg.target, false);
                              }}
                              onAuxClick={(e) => {
                                if (e.button === 1) {
                                  e.stopPropagation();
                                }
                              }}
                              title={tooltip}
                              className={linkClasses}
                            >
                              {linkIcon}
                              <span>{displayLabel}</span>
                            </a>
                          );
                        }

                        return (
                          <button
                            key={keyIdx}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (wikiLinks) {
                                wikiLinks.openTarget(seg.target, e.metaKey || e.ctrlKey);
                              } else {
                                setFocusBlockId(block.id);
                              }
                            }}
                            onAuxClick={(e) => {
                              if (e.button === 1 && wikiLinks) {
                                e.preventDefault();
                                e.stopPropagation();
                                wikiLinks.openTarget(seg.target, true);
                              }
                            }}
                            title={tooltip}
                            className={linkClasses}
                          >
                            {linkIcon}
                            <span>{displayLabel}</span>
                          </button>
                        );
                      };

                      return (
                        <div className="min-w-0 flex-1">
                          {showLivePreview ? (
                            <div
                              role="textbox"
                              tabIndex={0}
                              onClick={() => setFocusBlockId(block.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setFocusBlockId(block.id);
                                }
                              }}
                              className={`${baseInputClass} ${typeSpecificClass} cursor-text whitespace-pre-wrap break-words ${
                                block.type === 'todo' && block.checked
                                  ? 'line-through text-neutral-400 dark:text-neutral-500'
                                  : ''
                              }`}
                            >
                              {segments.map((seg, segIdx) =>
                                seg.kind === 'text' ? (
                                  <React.Fragment key={segIdx}>
                                    {renderInlineMarkdownText(seg.value)}
                                  </React.Fragment>
                                ) : seg.kind === 'tag' ? (
                                  renderTagElement(seg, segIdx)
                                ) : seg.kind === 'extlink' ? (
                                  renderExternalLinkElement(seg, segIdx)
                                ) : (
                                  renderLinkElement(seg, segIdx)
                                )
                              )}
                            </div>
                          ) : (
                            <textarea
                              ref={(el) => {
                                inputRefs.current[block.id] = el;
                                autoResize(el);
                              }}
                              rows={1}
                              value={block.content}
                              onFocus={() => {
                                setActiveBlockId(block.id);
                                setFocusedBlockId(block.id);
                              }}
                              onBlur={() => {
                                setFocusedBlockId((curr) =>
                                  curr === block.id ? null : curr
                                );
                              }}
                              onChange={(e) => {
                                autoResize(e.target);
                                handleContentChange(block, e.target.value);
                              }}
                              onKeyDown={(e) => handleKeyDown(e, block, index)}
                              placeholder={
                                block.type === 'h1'
                                  ? 'Heading 1'
                                  : block.type === 'h2'
                                  ? 'Heading 2'
                                  : block.type === 'h3'
                                  ? 'Heading 3'
                                  : block.type === 'todo'
                                  ? 'To-do'
                                  : block.type === 'bullet'
                                  ? 'List'
                                  : block.type === 'numbered'
                                  ? 'List'
                                  : block.type === 'quote'
                                  ? 'Empty quote'
                                  : block.type === 'callout'
                                  ? 'Type a callout...'
                                  : block.type === 'code'
                                  ? 'Write code...'
                                  : activeBlockId === block.id || blocks.length === 1
                                  ? "Write, press '/' for commands or '[[' to link..."
                                  : ''
                              }
                              className={`${baseInputClass} ${typeSpecificClass} ${
                                block.type === 'todo' && block.checked
                                  ? 'line-through text-neutral-400 dark:text-neutral-500'
                                  : ''
                              }`}
                            />
                          )}

                          {isEditingThisBlock && inlineLinksOnly.length > 0 && wikiLinks && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                              {inlineLinksOnly.map((seg, idx) => (
                                <span
                                  key={`${seg.raw}-${idx}`}
                                  onMouseDown={(e) => e.preventDefault()}
                                >
                                  {seg.kind === 'extlink'
                                    ? renderExternalLinkElement(seg, idx)
                                    : renderLinkElement(seg, idx)}
                                </span>
                              ))}
                            </div>
                          )}

                          {renderEmbeddedBase &&
                            block.type === 'paragraph' &&
                            (() => {
                              const embedMatch = block.content
                                .trim()
                                .match(
                                  /^!\[\[([^\[\]\n]+\.base)(?:#[^\[\]\n|]*)?(?:\|[^\[\]\n]*)?\]\]$/i
                                );
                              if (!embedMatch) return null;
                              const embeddedNode = renderEmbeddedBase(
                                embedMatch[1].trim()
                              );
                              if (!embeddedNode) return null;
                              return (
                                <div className="mt-2 rounded-xl border border-neutral-200 bg-neutral-50/40 p-3.5 dark:border-neutral-800 dark:bg-[#1E1E1C]">
                                  {embeddedNode}
                                </div>
                              );
                            })()}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Notion Slash Command Menu */}
                <AnimatePresence>
                  {isSlashOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.97 }}
                      transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute left-0 top-full z-30 mt-1 w-72 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                    >
                      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-neutral-400">
                        <span>Basic blocks</span>
                        <span className="font-mono text-[10px]">↑↓ to select</span>
                      </div>
                      <div className="max-h-64 overflow-y-auto">
                        {filteredSlashOptions.length === 0 ? (
                          <div className="px-2.5 py-2 text-xs text-neutral-500">
                            No matching blocks
                          </div>
                        ) : (
                          filteredSlashOptions.map((opt, optIdx) => (
                            <button
                              key={opt.type}
                              type="button"
                              onClick={() =>
                                convertBlockType(block.id, opt.type, true)
                              }
                              className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                                optIdx === slashIndex
                                  ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                                  : 'text-neutral-700 hover:bg-neutral-50 dark:text-neutral-300 dark:hover:bg-neutral-800/60'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
                                  {opt.icon}
                                </span>
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-medium">
                                    {opt.label}
                                  </div>
                                  <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                                    {opt.hint}
                                  </div>
                                </div>
                              </div>
                              <kbd className="shrink-0 rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-[10px] text-neutral-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-400">
                                {opt.shortcut}
                              </kbd>
                            </button>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Wikilink [[ Autocomplete Menu */}
                <AnimatePresence>
                  {wikiBlockId === block.id && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.97 }}
                      transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                      onMouseDown={(e) => e.preventDefault()}
                      className="absolute left-0 top-full z-30 mt-1 w-72 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                    >
                      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-neutral-400">
                        <span>Link note or project</span>
                        <span className="font-mono text-[10px]">↑↓ Enter</span>
                      </div>
                      <div className="max-h-60 overflow-y-auto">
                        {filteredWikiSuggestions.length === 0 ? (
                          <div className="px-2.5 py-2 text-xs text-neutral-500">
                            No matching notes or projects
                          </div>
                        ) : (
                          filteredWikiSuggestions.map((item, itemIdx) => (
                            <button
                              key={`${item.kind}-${item.target}`}
                              type="button"
                              onClick={() => insertWikiSuggestion(block, item)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                                itemIdx === wikiIndex
                                  ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                                  : 'text-neutral-700 hover:bg-neutral-50 dark:text-neutral-300 dark:hover:bg-neutral-800/60'
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                {item.kind === 'project' ? (
                                  <FolderKanban className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                ) : item.kind === 'file' ? (
                                  <HardDrive className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                                ) : item.kind === 'doc' ? (
                                  <FileText className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400" />
                                ) : (
                                  <FileText className="size-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                                )}
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-medium">
                                    {item.label}
                                  </div>
                                  {item.subtitle && (
                                    <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                                      {item.subtitle}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <span className="shrink-0 text-[10px] uppercase tracking-wider text-neutral-400">
                                {item.kind}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Tag # Autocomplete Menu */}
                <AnimatePresence>
                  {tagBlockId === block.id && filteredTagSuggestions.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -4, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.97 }}
                      transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                      onMouseDown={(e) => e.preventDefault()}
                      className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-[#242422]"
                    >
                      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-neutral-400">
                        <span>Insert tag</span>
                        <span className="font-mono text-[10px]">↑↓ Enter</span>
                      </div>
                      <div className="max-h-52 overflow-y-auto">
                        {filteredTagSuggestions.map((tagName, idx) => {
                          const tTheme = getTaskTagColorTheme(tagName, customTagColors);
                          return (
                            <button
                              key={tagName}
                              type="button"
                              onClick={() => insertTagSuggestion(block, tagName)}
                              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                idx === tagIndex
                                  ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                                  : 'text-neutral-700 hover:bg-neutral-50 dark:text-neutral-300 dark:hover:bg-neutral-800/60'
                              }`}
                            >
                              <Hash className="size-3 shrink-0 opacity-60" />
                              <span className={`font-medium ${tTheme.textClass}`}>
                                {tagName}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Inline Gemini AI Bar */}
                <AnimatePresence>
                  {aiBlockId === block.id && (
                    <BlockAiBar
                      blocks={blocks}
                      targetBlock={block}
                      documentTitle={documentTitle}
                      onInsertBlocks={(generated) => {
                        const next = [...blocks];
                        next.splice(index + 1, 0, ...generated);
                        onChange(next);
                        if (generated[0]) {
                          setFocusBlockId(generated[0].id);
                        }
                      }}
                      onReplaceBlock={(generated) => {
                        const next = [...blocks];
                        next.splice(index, 1, ...generated);
                        onChange(next);
                        if (generated[0]) {
                          setFocusBlockId(generated[0].id);
                        }
                      }}
                      onClose={() => setAiBlockId(null)}
                    />
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          );
        })}

        {/* Quiet click-to-append area below blocks */}
        <div className="-ml-2 mt-1 flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              const last = blocks[blocks.length - 1];
              if (last) {
                addBlockAfter(last.id, 'paragraph');
              } else {
                const first: DocBlock = {
                  id: uid('blk'),
                  type: 'paragraph',
                  content: '',
                };
                onChange([first]);
                setFocusBlockId(first.id);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New line</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const target =
                (activeBlockId && blocks.find((b) => b.id === activeBlockId)) ||
                blocks[blocks.length - 1];
              if (target) {
                setAiBlockId(target.id);
              } else {
                const first: DocBlock = {
                  id: uid('blk'),
                  type: 'paragraph',
                  content: '',
                };
                onChange([first]);
                setAiBlockId(first.id);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Ask Gemini</span>
          </button>
          {onCreateSubPage && (
            <button
              type="button"
              onClick={() => setSubPagePrompt({ title: '' })}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
            >
              <FilePlus2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>New sub-page</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Notion Sub-Page Title Modal */}
      <AnimatePresence>
        {subPagePrompt && onCreateSubPage && (
          <motion.div
            key="subpage-prompt-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-[45] flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
            onClick={() => setSubPagePrompt(null)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const cleanTitle =
                  subPagePrompt.title.trim() || 'Untitled Sub-page';
                onCreateSubPage(cleanTitle, subPagePrompt.replaceBlockId);
                setSubPagePrompt(null);
              }}
              className="w-full max-w-sm space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-[#20201E]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FilePlus2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="font-display text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                    New Sub-Page inside Document
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSubPagePrompt(null)}
                  className="rounded p-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  aria-label="Close sub-page prompt"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Creates a nested Google Doc linked inside this page so you can open and write in it whole-screen, just like Notion pages inside a page.
              </p>
              <input
                type="text"
                autoFocus
                value={subPagePrompt.title}
                onChange={(e) =>
                  setSubPagePrompt((prev) =>
                    prev ? { ...prev, title: e.target.value } : null
                  )
                }
                placeholder="Sub-page title..."
                className="w-full rounded-lg border border-neutral-200 bg-[#F8F8F7] px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-400 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-100"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSubPagePrompt(null)}
                  className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  <span>Create & Open Page</span>
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
