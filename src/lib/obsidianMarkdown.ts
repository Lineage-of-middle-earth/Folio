import {
  DocBlock,
  ObsidianBacklinkEntry,
  ObsidianNoteRecord,
  ObsidianWikilink,
} from '../types/workspace';
import { uid } from './googleWorkspaceApi';
import {
  isMarkdownTableRow,
  isMarkdownTableSeparator,
  parseMarkdownTable,
  serializeMarkdownTable,
} from './markdownTable';

/**
 * Splits leading YAML frontmatter (`---\n...\n---`) from the Markdown body
 * so frontmatter is preserved byte-for-byte when round-tripping through BlockEditor.
 */
export function splitFrontmatter(raw: string): {
  frontmatter: string;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { frontmatter: '', body: normalized };
  }
  const endIdx = normalized.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { frontmatter: '', body: normalized };
  }
  const afterClose = endIdx + 4;
  // Ensure the closing delimiter is followed by newline or EOF
  if (
    afterClose < normalized.length &&
    normalized[afterClose] !== '\n' &&
    normalized[afterClose] !== ' '
  ) {
    return { frontmatter: '', body: normalized };
  }
  const frontmatter = normalized.slice(0, afterClose).trimEnd();
  const body = normalized.slice(afterClose).replace(/^\n+/, '');
  return { frontmatter, body };
}

export interface FrontmatterProperty {
  key: string;
  value: string;
}

/**
 * Parses top-level YAML frontmatter properties for compact, read-only display.
 */
export function parseFrontmatterProperties(frontmatter: string): FrontmatterProperty[] {
  if (!frontmatter.trim()) return [];
  const lines = frontmatter
    .replace(/^---\s*\n?/, '')
    .replace(/\n?---\s*$/, '')
    .split('\n');

  const props: FrontmatterProperty[] = [];
  let currentKey: string | null = null;
  let listValues: string[] = [];

  const flushList = () => {
    if (currentKey && listValues.length > 0) {
      props.push({ key: currentKey, value: listValues.join(', ') });
      currentKey = null;
      listValues = [];
    }
  };

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listMatch = line.match(/^\s+-\s+(.+)$/);
    if (listMatch && currentKey) {
      listValues.push(listMatch[1].trim().replace(/^["']|["']$/g, ''));
      continue;
    }

    flushList();

    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1].trim();
      const rawVal = kvMatch[2].trim();
      if (!rawVal) {
        currentKey = key;
        listValues = [];
      } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
        const items = rawVal
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
        props.push({ key, value: items.join(', ') });
      } else {
        props.push({ key, value: rawVal.replace(/^["']|["']$/g, '') });
      }
    }
  }
  flushList();

  return props;
}

/**
 * Removes fenced code blocks and inline code spans before scanning for #tags or [[wikilinks]].
 */
function stripCodeRegions(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '');
}

/**
 * Extracts tags from both YAML frontmatter (`tags:` / `tag:`) and inline `#tag` mentions.
 */
export function extractTagsFromMarkdown(
  body: string,
  frontmatter: string
): string[] {
  const seen = new Map<string, string>();
  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#/, '').replace(/^["']|["']$/g, '');
    if (!clean || /^\d+$/.test(clean)) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, clean);
    }
  };

  // 1. YAML frontmatter tags
  if (frontmatter) {
    const props = parseFrontmatterProperties(frontmatter);
    for (const p of props) {
      if (p.key.toLowerCase() === 'tags' || p.key.toLowerCase() === 'tag') {
        p.value
          .split(/[\s,]+/)
          .filter(Boolean)
          .forEach(addTag);
      }
    }
  }

  // 2. Inline #tags in body (outside code blocks & URLs)
  const cleanBody = stripCodeRegions(body);
  const tagRegex = /(?:^|[\s(])#([A-Za-z][A-Za-z0-9_/-]*)/gm;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(cleanBody)) !== null) {
    addTag(match[1]);
  }

  return Array.from(seen.values());
}

export function normalizeObsidianTag(rawTag: string): string {
  return rawTag
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_/-]/gu, '')
    .replace(/^\/+|\/+$/g, '');
}

function parseFrontmatterTagList(frontmatter: string): string[] {
  if (!frontmatter.trim()) return [];
  const props = parseFrontmatterProperties(frontmatter);
  const seen = new Map<string, string>();
  for (const p of props) {
    if (p.key.toLowerCase() === 'tags' || p.key.toLowerCase() === 'tag') {
      p.value
        .split(/[\s,]+/)
        .map(normalizeObsidianTag)
        .filter(Boolean)
        .forEach((t) => {
          const k = t.toLowerCase();
          if (!seen.has(k)) seen.set(k, t);
        });
    }
  }
  return Array.from(seen.values());
}

function replaceFrontmatterTagsSection(
  frontmatter: string,
  nextTags: string[]
): string {
  if (!frontmatter.trim()) {
    if (nextTags.length === 0) return '';
    return `---\ntags:\n${nextTags.map((t) => `  - ${t}`).join('\n')}\n---`;
  }

  const lines = frontmatter
    .replace(/^---\s*\n?/, '')
    .replace(/\n?---\s*$/, '')
    .split('\n');

  const outLines: string[] = [];
  let skippingTagList = false;
  let insertedTags = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (skippingTagList) {
      if (/^\s+-\s+/.test(line) || /^\s*$/.test(line)) {
        continue;
      }
      skippingTagList = false;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (
      kvMatch &&
      (kvMatch[1].toLowerCase() === 'tags' || kvMatch[1].toLowerCase() === 'tag')
    ) {
      if (!kvMatch[2].trim()) {
        skippingTagList = true;
      }
      if (!insertedTags && nextTags.length > 0) {
        outLines.push('tags:');
        nextTags.forEach((t) => outLines.push(`  - ${t}`));
        insertedTags = true;
      }
      continue;
    }

    outLines.push(line);
  }

  if (!insertedTags && nextTags.length > 0) {
    outLines.push('tags:');
    nextTags.forEach((t) => outLines.push(`  - ${t}`));
  }

  if (outLines.every((l) => !l.trim())) {
    return '';
  }

  return `---\n${outLines.join('\n')}\n---`;
}

/**
 * Adds or removes a tag from an Obsidian Markdown note (preserving frontmatter & body).
 */
export function updateMarkdownNoteTags(
  rawMarkdown: string,
  action: { add?: string; remove?: string }
): string {
  const { frontmatter, body } = splitFrontmatter(rawMarkdown);
  const currentFmTags = parseFrontmatterTagList(frontmatter);
  let nextFmTags = [...currentFmTags];
  let nextBody = body;

  if (action.add) {
    const clean = normalizeObsidianTag(action.add);
    if (clean && !/^\d+$/.test(clean)) {
      const exists = nextFmTags.some((t) => t.toLowerCase() === clean.toLowerCase());
      if (!exists) {
        nextFmTags.push(clean);
      }
    }
  }

  if (action.remove) {
    const clean = normalizeObsidianTag(action.remove);
    if (clean) {
      const targetLower = clean.toLowerCase();
      nextFmTags = nextFmTags.filter((t) => t.toLowerCase() !== targetLower);
      // Also strip matching inline #tag occurrences outside code blocks
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const inlineRegex = new RegExp(`(^|[\\s(])#${escaped}(?=$|[\\s.,;:!?)])`, 'gi');
      nextBody = nextBody
        .split('\n')
        .map((line) =>
          line.replace(inlineRegex, '$1').replace(/[ \t]{2,}/g, ' ').trimEnd()
        )
        .join('\n');
    }
  }

  const nextFrontmatter = replaceFrontmatterTagsSection(frontmatter, nextFmTags);
  const trimmedBody = nextBody.replace(/^\n+/, '');
  if (nextFrontmatter) {
    return trimmedBody ? `${nextFrontmatter}\n\n${trimmedBody}` : `${nextFrontmatter}\n`;
  }
  return trimmedBody;
}

/**
 * Updates or inserts a single YAML frontmatter key/value in an Obsidian Markdown note.
 */
export function updateMarkdownFrontmatterProperty(
  rawMarkdown: string,
  rawKey: string,
  rawValue: string
): string {
  const key = rawKey.trim().replace(/[:\r\n]/g, '');
  if (!key) return rawMarkdown;
  const value = rawValue.replace(/\r?\n/g, ' ').trim();
  const formattedLine = value.includes(':') || value.includes('#')
    ? `${key}: "${value.replace(/"/g, '\\"')}"`
    : `${key}: ${value}`;

  const { frontmatter, body } = splitFrontmatter(rawMarkdown);
  let nextFrontmatter = '';

  if (!frontmatter) {
    if (!value) return rawMarkdown;
    nextFrontmatter = `---\n${formattedLine}\n---`;
  } else {
    const inner = frontmatter.replace(/^---\s*\n?/, '').replace(/\n?---\s*$/, '');
    const lines = inner ? inner.split('\n') : [];
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const keyRegex = new RegExp(`^${escapedKey}\\s*:`, 'i');
    const out: string[] = [];
    let replaced = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!replaced && keyRegex.test(line)) {
        replaced = true;
        // Skip indented list lines if replacing a multiline value
        while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1])) {
          i += 1;
        }
        if (value) {
          out.push(formattedLine);
        }
        continue;
      }
      out.push(line);
    }

    if (!replaced && value) {
      out.push(formattedLine);
    }

    nextFrontmatter = out.length > 0 ? `---\n${out.join('\n')}\n---` : '';
  }

  const trimmedBody = body.replace(/^\n+/, '');
  if (nextFrontmatter) {
    return trimmedBody ? `${nextFrontmatter}\n\n${trimmedBody}` : `${nextFrontmatter}\n`;
  }
  return trimmedBody;
}

/**
 * Extracts unique Obsidian [[wikilinks]] from Markdown body.
 */
export function extractWikilinks(body: string): ObsidianWikilink[] {
  const cleanBody = stripCodeRegions(body);
  const regex = /\[\[([^\[\]\n]+)\]\]/g;
  const seen = new Set<string>();
  const links: ObsidianWikilink[] = [];

  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleanBody)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;
    const [targetAndHeading, alias] = inner.split('|').map((s) => s.trim());
    const [rawTarget, heading] = targetAndHeading.split('#').map((s) => s.trim());
    const target = rawTarget.replace(/\.md$/i, '').trim();
    if (!target) continue;

    const dedupeKey = `${target.toLowerCase()}::${(alias || '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    links.push({
      raw: match[0],
      target,
      heading: heading || undefined,
      alias: alias || undefined,
    });
  }

  return links;
}

/**
 * Converts a Markdown body (without YAML frontmatter) into Folio DocBlock[].
 */
export function markdownToBlocks(body: string): DocBlock[] {
  const normalized = body.replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return [{ id: uid('blk'), type: 'paragraph', content: '' }];
  }

  const lines = normalized.split('\n');
  const blocks: DocBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip empty spacing lines
    if (trimmed === '') {
      i++;
      continue;
    }

    // Fenced code block ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().split(/\s+/)[0]?.toLowerCase() || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      const codeBody = codeLines.join('\n');
      const looksLikeBaseYaml =
        (lang === 'yaml' || lang === '') &&
        /^views:\s*$/m.test(codeBody) &&
        /^\s*-\s*type:\s*(?:table|cards|card|gallery|list|board|kanban)\b/m.test(codeBody);
      blocks.push({
        id: uid('blk'),
        type:
          lang === 'base' || lang === 'bases' || looksLikeBaseYaml
            ? 'base'
            : lang === 'query'
            ? 'query'
            : 'code',
        content: codeBody,
      });
      continue;
    }

    // Markdown GFM Table (| col1 | col2 | followed by | --- | --- |)
    if (
      isMarkdownTableRow(line) &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1])
    ) {
      const tableLines: string[] = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && isMarkdownTableRow(lines[i])) {
        tableLines.push(lines[i]);
        i++;
      }
      const parsed = parseMarkdownTable(tableLines.join('\n'));
      blocks.push({
        id: uid('blk'),
        type: 'table',
        content: serializeMarkdownTable(parsed.headers, parsed.rows),
      });
      continue;
    }

    // Divider (---, ***, ___)
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ id: uid('blk'), type: 'divider', content: '' });
      i++;
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      blocks.push({ id: uid('blk'), type: 'h3', content: line.slice(4) });
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push({ id: uid('blk'), type: 'h2', content: line.slice(3) });
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push({ id: uid('blk'), type: 'h1', content: line.slice(2) });
      i++;
      continue;
    }

    // Task checkboxes: - [ ] / - [x] / * [ ] / * [x]
    const todoMatch = line.match(/^\s*[-*+]\s+\[([ xX])\]\s?(.*)$/);
    if (todoMatch) {
      blocks.push({
        id: uid('blk'),
        type: 'todo',
        checked: todoMatch[1].toLowerCase() === 'x',
        content: todoMatch[2],
      });
      i++;
      continue;
    }

    // Bulleted list
    const bulletMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push({
        id: uid('blk'),
        type: 'bullet',
        content: bulletMatch[1],
      });
      i++;
      continue;
    }

    // Numbered list
    const numMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numMatch) {
      blocks.push({
        id: uid('blk'),
        type: 'numbered',
        content: numMatch[1],
      });
      i++;
      continue;
    }

    // Obsidian callout (> [!note] Title, or foldable > [!todo]+ / > [!note]- Title)
    const calloutMatch = line.match(/^\s*>\s*\[!([A-Za-z0-9_-]+)\]([+-])?\s*(.*)$/);
    if (calloutMatch) {
      const cType = calloutMatch[1];
      const foldMark = calloutMatch[2] || '';
      const parts: string[] = [];
      if (calloutMatch[3].trim()) {
        parts.push(calloutMatch[3].trim());
      }
      i++;
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        parts.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push({
        id: uid('blk'),
        type: 'callout',
        calloutTag: foldMark ? `${cType}|${foldMark}` : cType,
        content: parts.join('\n').trim(),
      });
      continue;
    }

    // Standard blockquote
    if (line.startsWith('>')) {
      const quoteLines: string[] = [line.replace(/^>\s?/, '')];
      i++;
      while (
        i < lines.length &&
        lines[i].startsWith('>') &&
        !/^>\s*\[!/.test(lines[i])
      ) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({
        id: uid('blk'),
        type: 'quote',
        content: quoteLines.join('\n'),
      });
      continue;
    }

    // Default paragraph
    blocks.push({
      id: uid('blk'),
      type: 'paragraph',
      content: line,
    });
    i++;
  }

  return blocks.length > 0
    ? blocks
    : [{ id: uid('blk'), type: 'paragraph', content: '' }];
}

/**
 * Serializes Folio DocBlock[] back into clean Obsidian-compatible Markdown,
 * preserving any original YAML frontmatter unchanged at the top.
 */
export function blocksToMarkdown(
  blocks: DocBlock[],
  frontmatter: string
): string {
  const outLines: string[] = [];
  let numberedCounter = 0;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type === 'numbered') {
      numberedCounter += 1;
    } else {
      numberedCounter = 0;
    }

    switch (block.type) {
      case 'h1':
        outLines.push(`# ${block.content}`);
        break;
      case 'h2':
        outLines.push(`## ${block.content}`);
        break;
      case 'h3':
        outLines.push(`### ${block.content}`);
        break;
      case 'todo':
        outLines.push(`- [${block.checked ? 'x' : ' '}] ${block.content}`);
        break;
      case 'bullet':
        outLines.push(`- ${block.content}`);
        break;
      case 'numbered':
        outLines.push(`${numberedCounter}. ${block.content}`);
        break;
      case 'quote': {
        const qLines = (block.content || '').split('\n');
        outLines.push(qLines.map((l) => `> ${l}`).join('\n'));
        break;
      }
      case 'callout': {
        const cLines = (block.content || '').split('\n');
        const [rawType, rawFold] = (block.calloutTag || 'note').split('|');
        const marker = `[!${rawType || 'note'}]${rawFold || ''}`;
        if (cLines.length <= 1) {
          outLines.push(`> ${marker}\n> ${cLines[0] || ''}`);
        } else {
          outLines.push(
            `> ${marker} ${cLines[0]}\n${cLines
              .slice(1)
              .map((l) => `> ${l}`)
              .join('\n')}`
          );
        }
        break;
      }
      case 'code':
        outLines.push(`\`\`\`\n${block.content}\n\`\`\``);
        break;
      case 'base':
        outLines.push(`\`\`\`base\n${block.content}\n\`\`\``);
        break;
      case 'query':
        outLines.push(`\`\`\`query\n${block.content}\n\`\`\``);
        break;
      case 'divider':
        outLines.push('---');
        break;
      case 'table':
        outLines.push(block.content);
        break;
      case 'page':
        outLines.push(`[[${block.content || 'Untitled'}]]`);
        break;
      default:
        outLines.push(block.content);
        break;
    }
  }

  // Collapse clean blank lines between block sections where natural
  const body = outLines.join('\n\n').replace(/\n{3,}/g, '\n\n');
  const trimmedBody = blocks.length === 1 && !blocks[0].content ? '' : body;

  if (frontmatter.trim()) {
    return trimmedBody
      ? `${frontmatter.trimEnd()}\n\n${trimmedBody}\n`
      : `${frontmatter.trimEnd()}\n`;
  }
  return trimmedBody ? `${trimmedBody}\n` : '';
}

export function normalizeNoteKey(pathOrName: string): string {
  return pathOrName.trim().replace(/\.md$/i, '').toLowerCase();
}

export function getNoteBaseName(path: string): string {
  const parts = path.split('/');
  const filename = parts[parts.length - 1] || path;
  return filename.replace(/\.md$/i, '');
}

export function getParentFolderPath(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

export function countWords(markdownBody: string): number {
  const clean = stripCodeRegions(markdownBody)
    .replace(/[#>*_`~\[\]()|-]/g, ' ')
    .trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

export function buildNoteRecordFromMarkdown(
  path: string,
  rawMarkdown: string,
  lastModified: number,
  options?: { dirty?: boolean; lastSavedAt?: string | null }
): ObsidianNoteRecord {
  const { frontmatter, body } = splitFrontmatter(rawMarkdown);
  return {
    path,
    title: getNoteBaseName(path),
    rawMarkdown,
    frontmatter,
    blocks: markdownToBlocks(body),
    tags: extractTagsFromMarkdown(body, frontmatter),
    outgoingLinks: extractWikilinks(body),
    dirty: options?.dirty ?? false,
    isSaving: false,
    lastSavedAt: options?.lastSavedAt ?? null,
    lastModified,
  };
}

/**
 * Resolves a [[wikilink]] target against all known vault note paths.
 * Matches exact vault-relative path first, then case-insensitive basename.
 */
export function resolveWikilinkPath(
  target: string,
  allNotePaths: string[]
): string | null {
  const normTarget = normalizeNoteKey(target);
  if (!normTarget) return null;

  // 1. Exact relative path match
  const exact = allNotePaths.find((p) => normalizeNoteKey(p) === normTarget);
  if (exact) return exact;

  // 2. Basename match
  const byBase = allNotePaths.find(
    (p) => normalizeNoteKey(getNoteBaseName(p)) === normTarget
  );
  return byBase || null;
}

/**
 * Builds an incoming backlinks index keyed by target note path.
 */
export function buildBacklinkIndex(
  notesByPath: Record<string, ObsidianNoteRecord>,
  allNotePaths: string[]
): Record<string, ObsidianBacklinkEntry[]> {
  const index: Record<string, ObsidianBacklinkEntry[]> = {};

  Object.values(notesByPath).forEach((note) => {
    if (note.outgoingLinks.length === 0) return;
    const { body } = splitFrontmatter(note.rawMarkdown);
    const lines = body.split('\n');

    note.outgoingLinks.forEach((link) => {
      const resolvedPath = resolveWikilinkPath(link.target, allNotePaths);
      if (!resolvedPath || resolvedPath === note.path) return;

      const matchingLine =
        lines.find((l) => l.includes(link.raw))?.trim() || link.raw;
      const snippet =
        matchingLine.length > 110
          ? `${matchingLine.slice(0, 107)}...`
          : matchingLine;

      if (!index[resolvedPath]) {
        index[resolvedPath] = [];
      }
      if (!index[resolvedPath].some((b) => b.sourcePath === note.path)) {
        index[resolvedPath].push({
          sourcePath: note.path,
          sourceTitle: note.title,
          snippet,
        });
      }
    });
  });

  return index;
}
