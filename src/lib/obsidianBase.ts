import { ObsidianNoteRecord } from '../types/workspace';
import {
  FrontmatterProperty,
  countWords,
  getParentFolderPath,
  normalizeObsidianTag,
  parseFrontmatterProperties,
} from './obsidianMarkdown';

export interface ObsidianBaseSortRule {
  property: string;
  direction: 'ASC' | 'DESC';
}

export interface ObsidianBaseViewConfig {
  type: 'table' | 'cards' | 'list';
  name: string;
  filters?: unknown;
  order: string[];
  sort: ObsidianBaseSortRule[];
  limit?: number;
}

export interface ObsidianBasePropertyMeta {
  displayName?: string;
}

export interface ParsedObsidianBase {
  filters?: unknown;
  properties: Record<string, ObsidianBasePropertyMeta>;
  views: ObsidianBaseViewConfig[];
}

export const DEFAULT_OBSIDIAN_BASE_YAML = `views:
  - type: table
    name: Notes Database
    order:
      - file.name
      - file.folder
      - file.tags
      - status
      - priority
      - file.mtime
    sort:
      - property: file.mtime
        direction: DESC
  - type: cards
    name: Cards
`;

// ============================================================================
// LIGHTWEIGHT YAML SUBSET PARSER FOR OBSIDIAN .BASE FILES
// ============================================================================

interface YamlLine {
  indent: number;
  text: string;
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i).trimEnd();
      }
    }
  }
  return line.trimEnd();
}

function parseScalarYaml(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '~' || trimmed === 'null') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => parseScalarYaml(item));
  }
  return trimmed;
}

function splitKeyValue(text: string): { key: string; valueRaw: string } | null {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble) {
      const next = text[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const rawKey = text.slice(0, i).trim();
        const key = String(parseScalarYaml(rawKey) ?? rawKey);
        const valueRaw = text.slice(i + 1).trim();
        return { key, valueRaw };
      }
    }
  }
  return null;
}

function parseYamlLines(raw: string): Record<string, unknown> {
  const cleaned: YamlLine[] = [];
  for (const rawLine of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const noComment = stripInlineComment(rawLine);
    if (!noComment.trim()) continue;
    const indent = noComment.search(/\S/);
    cleaned.push({ indent, text: noComment.slice(indent) });
  }
  if (cleaned.length === 0) return {};

  const parseNode = (idx: number, minIndent: number): { value: unknown; nextIdx: number } => {
    if (idx >= cleaned.length) return { value: null, nextIdx: idx };
    const first = cleaned[idx];
    if (first.text.startsWith('-')) {
      return parseArray(idx, first.indent);
    }
    return parseObject(idx, minIndent);
  };

  const parseArray = (startIdx: number, arrIndent: number): { value: unknown[]; nextIdx: number } => {
    const result: unknown[] = [];
    let i = startIdx;

    while (i < cleaned.length) {
      const line = cleaned[i];
      if (line.indent < arrIndent) break;
      if (line.indent > arrIndent) break;
      if (!line.text.startsWith('-')) break;

      const afterDash = line.text.slice(1).trim();
      if (!afterDash) {
        if (i + 1 < cleaned.length && cleaned[i + 1].indent > arrIndent) {
          const child = parseNode(i + 1, cleaned[i + 1].indent);
          result.push(child.value);
          i = child.nextIdx;
        } else {
          result.push(null);
          i += 1;
        }
        continue;
      }

      const kv = splitKeyValue(afterDash);
      if (kv) {
        const obj: Record<string, unknown> = {};
        const itemIndent = arrIndent + 2;
        if (kv.valueRaw) {
          obj[kv.key] = parseScalarYaml(kv.valueRaw);
          i += 1;
        } else if (i + 1 < cleaned.length && cleaned[i + 1].indent > arrIndent) {
          const child = parseNode(i + 1, cleaned[i + 1].indent);
          obj[kv.key] = child.value;
          i = child.nextIdx;
        } else {
          obj[kv.key] = null;
          i += 1;
        }

        // Parse remaining keys belonging to this array object
        while (i < cleaned.length && cleaned[i].indent >= itemIndent && !cleaned[i].text.startsWith('-')) {
          const nextKv = splitKeyValue(cleaned[i].text);
          if (!nextKv) {
            i += 1;
            continue;
          }
          const keyIndent = cleaned[i].indent;
          if (nextKv.valueRaw) {
            obj[nextKv.key] = parseScalarYaml(nextKv.valueRaw);
            i += 1;
          } else if (i + 1 < cleaned.length && cleaned[i + 1].indent > keyIndent) {
            const child = parseNode(i + 1, cleaned[i + 1].indent);
            obj[nextKv.key] = child.value;
            i = child.nextIdx;
          } else {
            obj[nextKv.key] = null;
            i += 1;
          }
        }
        result.push(obj);
      } else {
        result.push(parseScalarYaml(afterDash));
        i += 1;
      }
    }

    return { value: result, nextIdx: i };
  };

  const parseObject = (startIdx: number, objIndent: number): { value: Record<string, unknown>; nextIdx: number } => {
    const obj: Record<string, unknown> = {};
    let i = startIdx;

    while (i < cleaned.length) {
      const line = cleaned[i];
      if (line.indent < objIndent) break;
      if (line.text.startsWith('-')) break;
      const kv = splitKeyValue(line.text);
      if (!kv) {
        i += 1;
        continue;
      }
      if (kv.valueRaw) {
        obj[kv.key] = parseScalarYaml(kv.valueRaw);
        i += 1;
      } else if (i + 1 < cleaned.length && cleaned[i + 1].indent > line.indent) {
        const child = parseNode(i + 1, cleaned[i + 1].indent);
        obj[kv.key] = child.value;
        i = child.nextIdx;
      } else {
        obj[kv.key] = null;
        i += 1;
      }
    }

    return { value: obj, nextIdx: i };
  };

  const parsed = parseObject(0, cleaned[0].indent);
  return parsed.value;
}

export function parseObsidianBase(rawContent: string, fallbackName = 'Database'): ParsedObsidianBase {
  const doc = parseYamlLines(rawContent);

  const properties: Record<string, ObsidianBasePropertyMeta> = {};
  if (doc.properties && typeof doc.properties === 'object' && !Array.isArray(doc.properties)) {
    for (const [propKey, meta] of Object.entries(doc.properties as Record<string, unknown>)) {
      if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
        const displayName = (meta as Record<string, unknown>).displayName;
        properties[propKey] = {
          displayName: typeof displayName === 'string' ? displayName : undefined,
        };
      } else {
        properties[propKey] = {};
      }
    }
  }

  const rawViews = Array.isArray(doc.views) ? doc.views : [];
  const views: ObsidianBaseViewConfig[] = [];

  for (const item of rawViews) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const v = item as Record<string, unknown>;
    const rawType = typeof v.type === 'string' ? v.type.toLowerCase() : 'table';
    const type: 'table' | 'cards' | 'list' =
      rawType === 'cards' ? 'cards' : rawType === 'list' ? 'list' : 'table';
    const name =
      typeof v.name === 'string' && v.name.trim()
        ? v.name.trim()
        : type === 'cards'
        ? 'Cards'
        : type === 'list'
        ? 'List'
        : fallbackName;
    const order = Array.isArray(v.order)
      ? v.order.map((x) => String(x)).filter(Boolean)
      : [];
    const sort: ObsidianBaseSortRule[] = Array.isArray(v.sort)
      ? v.sort
          .map((s) => {
            if (typeof s === 'string') {
              return { property: s, direction: 'ASC' as const };
            }
            if (s && typeof s === 'object' && !Array.isArray(s)) {
              const so = s as Record<string, unknown>;
              const prop = typeof so.property === 'string' ? so.property : String(so.column || '');
              const dir = String(so.direction || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
              if (prop) return { property: prop, direction: dir as 'ASC' | 'DESC' };
            }
            return null;
          })
          .filter((x): x is ObsidianBaseSortRule => x !== null)
      : [];
    const limit = typeof v.limit === 'number' && v.limit > 0 ? v.limit : undefined;
    views.push({
      type,
      name,
      filters: v.filters,
      order,
      sort,
      limit,
    });
  }

  if (views.length === 0) {
    views.push({
      type: 'table',
      name: fallbackName || 'Table',
      order: ['file.name', 'file.folder', 'file.tags', 'file.mtime'],
      sort: [{ property: 'file.mtime', direction: 'DESC' }],
    });
  }

  return {
    filters: doc.filters,
    properties,
    views,
  };
}

// ============================================================================
// QUERY & PROPERTY EVALUATION AGAINST VAULT NOTES
// ============================================================================

export function stripBaseQuote(val: string): string {
  const t = val.trim();
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1);
  }
  return t;
}

export function getNoteFieldValue(
  note: ObsidianNoteRecord,
  rawFieldKey: string,
  frontmatterProps?: FrontmatterProperty[]
): string {
  const key = rawFieldKey.trim();
  const lower = key.toLowerCase();

  if (lower === 'file.name' || lower === 'name' || lower === 'title') {
    return note.title;
  }
  if (lower === 'file.path' || lower === 'path') {
    return note.path;
  }
  if (lower === 'file.folder' || lower === 'folder') {
    return getParentFolderPath(note.path) || 'Vault root';
  }
  if (lower === 'file.ext' || lower === 'ext') {
    return 'md';
  }
  if (lower === 'file.tags' || lower === 'tags') {
    return note.tags.map((t) => `#${t}`).join(', ');
  }
  if (lower === 'file.links' || lower === 'links') {
    return String(note.outgoingLinks.length);
  }
  if (lower === 'file.words' || lower === 'words') {
    const body = note.blocks.map((b) => b.content).join('\n');
    return String(countWords(body));
  }
  if (lower === 'file.mtime' || lower === 'updated' || lower === 'modified') {
    if (!note.lastModified) return '';
    return new Date(note.lastModified).toISOString().slice(0, 10);
  }

  const propName = lower.startsWith('note.') ? key.slice(5) : key;
  const props = frontmatterProps ?? parseFrontmatterProperties(note.frontmatter);
  const hit = props.find((p) => p.key.toLowerCase() === propName.toLowerCase());
  return hit ? hit.value : '';
}

function evalExpressionString(
  exprRaw: string,
  note: ObsidianNoteRecord,
  props: FrontmatterProperty[]
): boolean {
  let expr = exprRaw.trim();
  if (!expr) return true;

  let negated = false;
  if (expr.startsWith('!')) {
    negated = true;
    expr = expr.slice(1).trim();
  }

  const evalPositive = (): boolean => {
    // file.inFolder("...")
    const folderFn = expr.match(/^file\.inFolder\((.+)\)$/i);
    if (folderFn) {
      const targetFolder = stripBaseQuote(folderFn[1]).replace(/^\/+|\/+$/g, '').toLowerCase();
      const noteFolder = getParentFolderPath(note.path).toLowerCase();
      return (
        noteFolder === targetFolder ||
        (Boolean(targetFolder) && noteFolder.startsWith(`${targetFolder}/`))
      );
    }

    // file.hasTag("...")
    const tagFn = expr.match(/^file\.hasTag\((.+)\)$/i);
    if (tagFn) {
      const targetTag = normalizeObsidianTag(stripBaseQuote(tagFn[1])).toLowerCase();
      return note.tags.some(
        (t) => t.toLowerCase() === targetTag || t.toLowerCase().startsWith(`${targetTag}/`)
      );
    }

    // file.hasLink("...")
    const linkFn = expr.match(/^file\.hasLink\((.+)\)$/i);
    if (linkFn) {
      const targetLink = stripBaseQuote(linkFn[1]).replace(/\.md$/i, '').toLowerCase();
      return note.outgoingLinks.some((l) => l.target.toLowerCase() === targetLink);
    }

    // field.contains("...")
    const containsFn = expr.match(/^([A-Za-z0-9_.-]+)\.contains\((.+)\)$/i);
    if (containsFn) {
      const fieldVal = getNoteFieldValue(note, containsFn[1], props).toLowerCase();
      const needle = stripBaseQuote(containsFn[2]).toLowerCase();
      return fieldVal.includes(needle);
    }

    // Comparisons ==, !=, >=, <=, >, <
    const cmpMatch = expr.match(/^([A-Za-z0-9_.-]+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
    if (cmpMatch) {
      const [, fieldKey, op, rawRhs] = cmpMatch;
      const lhs = getNoteFieldValue(note, fieldKey, props).trim();
      const rhs = stripBaseQuote(rawRhs).trim();
      if (op === '==') return lhs.toLowerCase() === rhs.toLowerCase();
      if (op === '!=') return lhs.toLowerCase() !== rhs.toLowerCase();
      const lhsNum = Number(lhs);
      const rhsNum = Number(rhs);
      if (!Number.isNaN(lhsNum) && !Number.isNaN(rhsNum)) {
        if (op === '>') return lhsNum > rhsNum;
        if (op === '<') return lhsNum < rhsNum;
        if (op === '>=') return lhsNum >= rhsNum;
        if (op === '<=') return lhsNum <= rhsNum;
      }
      if (op === '>') return lhs.localeCompare(rhs) > 0;
      if (op === '<') return lhs.localeCompare(rhs) < 0;
      if (op === '>=') return lhs.localeCompare(rhs) >= 0;
      if (op === '<=') return lhs.localeCompare(rhs) <= 0;
    }

    // Bare property truthiness
    const val = getNoteFieldValue(note, expr, props).trim();
    return Boolean(val) && val.toLowerCase() !== 'false';
  };

  const res = evalPositive();
  return negated ? !res : res;
}

export function evaluateBaseFilterNode(
  filterNode: unknown,
  note: ObsidianNoteRecord,
  props: FrontmatterProperty[]
): boolean {
  if (filterNode === null || filterNode === undefined) return true;
  if (typeof filterNode === 'string') {
    return evalExpressionString(filterNode, note, props);
  }
  if (Array.isArray(filterNode)) {
    return filterNode.every((item) => evaluateBaseFilterNode(item, note, props));
  }
  if (typeof filterNode === 'object') {
    const obj = filterNode as Record<string, unknown>;
    if ('and' in obj && Array.isArray(obj.and)) {
      return obj.and.every((item) => evaluateBaseFilterNode(item, note, props));
    }
    if ('or' in obj && Array.isArray(obj.or)) {
      return obj.or.some((item) => evaluateBaseFilterNode(item, note, props));
    }
    if ('not' in obj) {
      if (Array.isArray(obj.not)) {
        return !obj.not.some((item) => evaluateBaseFilterNode(item, note, props));
      }
      return !evaluateBaseFilterNode(obj.not, note, props);
    }
  }
  return true;
}

export function formatBaseColumnLabel(
  colKey: string,
  propertyMeta?: Record<string, ObsidianBasePropertyMeta>
): string {
  const custom = propertyMeta?.[colKey]?.displayName;
  if (custom) return custom;
  const clean = colKey.replace(/^note\./i, '').replace(/^file\./i, '');
  if (clean === 'mtime') return 'Updated';
  if (clean === 'name') return 'Name';
  if (clean === 'folder') return 'Folder';
  if (clean === 'tags') return 'Tags';
  if (clean === 'links') return 'Links';
  if (clean === 'words') return 'Words';
  if (clean === 'path') return 'Path';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}
