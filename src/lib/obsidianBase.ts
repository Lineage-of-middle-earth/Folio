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
  type: 'table' | 'cards' | 'list' | 'board';
  name: string;
  filters?: unknown;
  order: string[];
  sort: ObsidianBaseSortRule[];
  limit?: number;
  groupBy?: string;
}

export interface ObsidianBasePropertyMeta {
  displayName?: string;
}

export interface ParsedObsidianBase {
  filters?: unknown;
  formulas: Record<string, string>;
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

function hasUnclosedQuote(val: string): "'" | '"' | null {
  const t = val.trim();
  if (t.startsWith("'") && (t.length === 1 || !t.endsWith("'"))) return "'";
  if (t.startsWith('"') && (t.length === 1 || !t.endsWith('"'))) return '"';
  return null;
}

function parseYamlLines(raw: string): Record<string, unknown> {
  const rawLines = raw.replace(/\r\n?/g, '\n').split('\n');
  const cleaned: YamlLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const noComment = stripInlineComment(rawLines[i]);
    if (!noComment.trim()) continue;
    const indent = noComment.search(/\S/);
    let text = noComment.slice(indent);

    // Join multi-line quoted scalars (e.g. long Obsidian Base formulas wrapped across lines)
    const kv = splitKeyValue(text);
    if (kv && kv.valueRaw) {
      const openQuote = hasUnclosedQuote(kv.valueRaw);
      if (openQuote) {
        const parts = [text];
        while (i + 1 < rawLines.length) {
          i++;
          const nextNoComment = stripInlineComment(rawLines[i]);
          if (!nextNoComment.trim()) continue;
          const nextTrimmed = nextNoComment.trim();
          parts.push(nextTrimmed);
          if (nextTrimmed.endsWith(openQuote)) break;
        }
        text = parts.join(' ');
      }
    }

    cleaned.push({ indent, text });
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

  const formulas: Record<string, string> = {};
  if (doc.formulas && typeof doc.formulas === 'object' && !Array.isArray(doc.formulas)) {
    for (const [fKey, fVal] of Object.entries(doc.formulas as Record<string, unknown>)) {
      if (fVal !== null && fVal !== undefined) {
        formulas[fKey] = String(fVal);
      }
    }
  }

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
    const type: 'table' | 'cards' | 'list' | 'board' =
      rawType === 'cards' || rawType === 'card' || rawType === 'gallery'
        ? 'cards'
        : rawType === 'list'
        ? 'list'
        : rawType === 'board' || rawType === 'kanban'
        ? 'board'
        : 'table';
    const name =
      typeof v.name === 'string' && v.name.trim()
        ? v.name.trim()
        : type === 'cards'
        ? 'Cards'
        : type === 'list'
        ? 'List'
        : type === 'board'
        ? 'Board'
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
    let groupBy: string | undefined;
    if (typeof v.groupBy === 'string' && v.groupBy.trim()) {
      groupBy = v.groupBy.trim();
    } else if (v.groupBy && typeof v.groupBy === 'object' && !Array.isArray(v.groupBy)) {
      const gp = (v.groupBy as Record<string, unknown>).property;
      if (typeof gp === 'string' && gp.trim()) groupBy = gp.trim();
    }
    views.push({
      type,
      name,
      filters: v.filters,
      order,
      sort,
      limit,
      groupBy,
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
    formulas,
    properties,
    views,
  };
}

// ============================================================================
// QUERY, FORMULA & PROPERTY EVALUATION AGAINST VAULT NOTES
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

function splitTopLevelByChar(expr: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
      else if (depth === 0 && ch === sep) {
        parts.push(expr.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  parts.push(expr.slice(start).trim());
  return parts;
}

export function evaluateBaseFormulaExpr(
  rawExpr: string,
  note: ObsidianNoteRecord,
  frontmatterProps: FrontmatterProperty[],
  formulas: Record<string, string> = {},
  depth = 0
): string {
  if (depth > 6) return '';
  const expr = rawExpr.trim();
  if (!expr) return '';

  // String concatenation: a + b + ...
  const addParts = splitTopLevelByChar(expr, '+');
  if (addParts.length > 1) {
    return addParts
      .map((p) => evaluateBaseFormulaExpr(p, note, frontmatterProps, formulas, depth + 1))
      .join('');
  }

  // Quoted string literal
  if (
    (expr.startsWith('"') && expr.endsWith('"') && expr.length >= 2) ||
    (expr.startsWith("'") && expr.endsWith("'") && expr.length >= 2)
  ) {
    return expr.slice(1, -1);
  }

  // Numeric literal
  if (/^-?\d+(\.\d+)?$/.test(expr)) {
    return expr;
  }

  // if(condition, trueExpr, falseExpr)
  if (/^if\s*\(/i.test(expr) && expr.endsWith(')')) {
    const openIdx = expr.indexOf('(');
    const inner = expr.slice(openIdx + 1, -1);
    const args = splitTopLevelByChar(inner, ',');
    if (args.length >= 2) {
      const condPassed = evalExpressionString(
        args[0],
        note,
        frontmatterProps,
        formulas,
        depth + 1
      );
      if (condPassed) {
        return evaluateBaseFormulaExpr(args[1], note, frontmatterProps, formulas, depth + 1);
      }
      return args[2] !== undefined
        ? evaluateBaseFormulaExpr(args[2], note, frontmatterProps, formulas, depth + 1)
        : '';
    }
  }

  return getNoteFieldValue(note, expr, frontmatterProps, formulas, depth + 1);
}

export function getNoteFieldValue(
  note: ObsidianNoteRecord,
  rawFieldKey: string,
  frontmatterProps?: FrontmatterProperty[],
  formulas: Record<string, string> = {},
  depth = 0
): string {
  const key = rawFieldKey.trim();
  const lower = key.toLowerCase();

  if (lower.startsWith('formula.')) {
    const formulaKey = key.slice(8).trim();
    const formulaExpr =
      formulas[formulaKey] ??
      Object.entries(formulas).find(
        ([k]) => k.toLowerCase() === formulaKey.toLowerCase()
      )?.[1];
    if (formulaExpr) {
      const props = frontmatterProps ?? parseFrontmatterProperties(note.frontmatter);
      return evaluateBaseFormulaExpr(formulaExpr, note, props, formulas, depth + 1);
    }
    return '';
  }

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
  if (lower === 'file.size' || lower === 'size') {
    return String(note.rawMarkdown.length);
  }
  if (lower === 'file.mtime' || lower === 'updated' || lower === 'modified' || lower === 'file.ctime') {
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
  props: FrontmatterProperty[],
  formulas: Record<string, string> = {},
  depth = 0
): boolean {
  let expr = exprRaw.trim();
  if (!expr) return true;

  let negated = false;
  if (expr.startsWith('!')) {
    negated = true;
    expr = expr.slice(1).trim();
  }

  const evalPositive = (): boolean => {
    // file.inFolder("...", ...)
    const folderFn = expr.match(/^file\.inFolder\((.+)\)$/i);
    if (folderFn) {
      const targets = splitTopLevelByChar(folderFn[1], ',')
        .map((a) => stripBaseQuote(a).replace(/^\/+|\/+$/g, '').toLowerCase())
        .filter(Boolean);
      const noteFolder = getParentFolderPath(note.path).toLowerCase();
      return targets.some(
        (targetFolder) =>
          noteFolder === targetFolder || noteFolder.startsWith(`${targetFolder}/`)
      );
    }

    // file.hasTag("...", ...)
    const tagFn = expr.match(/^file\.hasTag\((.+)\)$/i);
    if (tagFn) {
      const targets = splitTopLevelByChar(tagFn[1], ',')
        .map((a) => normalizeObsidianTag(stripBaseQuote(a)).toLowerCase())
        .filter(Boolean);
      return targets.some((targetTag) =>
        note.tags.some(
          (t) => t.toLowerCase() === targetTag || t.toLowerCase().startsWith(`${targetTag}/`)
        )
      );
    }

    // file.hasLink("...")
    const linkFn = expr.match(/^file\.hasLink\((.+)\)$/i);
    if (linkFn) {
      const targets = splitTopLevelByChar(linkFn[1], ',')
        .map((a) => stripBaseQuote(a).replace(/\.md$/i, '').toLowerCase())
        .filter(Boolean);
      return targets.some((targetLink) =>
        note.outgoingLinks.some((l) => l.target.toLowerCase() === targetLink)
      );
    }

    // field.isEmpty()
    const emptyFn = expr.match(/^([A-Za-z0-9_.-]+)\.isEmpty\(\s*\)$/i);
    if (emptyFn) {
      const fieldVal = getNoteFieldValue(note, emptyFn[1], props, formulas, depth + 1).trim();
      return fieldVal.length === 0;
    }

    // field.containsAny("a", "b")
    const containsAnyFn = expr.match(/^([A-Za-z0-9_.-]+)\.containsAny\((.+)\)$/i);
    if (containsAnyFn) {
      const fieldVal = getNoteFieldValue(note, containsAnyFn[1], props, formulas, depth + 1).toLowerCase();
      const needles = splitTopLevelByChar(containsAnyFn[2], ',')
        .map((a) => stripBaseQuote(a).toLowerCase())
        .filter(Boolean);
      return needles.some((n) => fieldVal.includes(n));
    }

    // field.containsAll("a", "b")
    const containsAllFn = expr.match(/^([A-Za-z0-9_.-]+)\.containsAll\((.+)\)$/i);
    if (containsAllFn) {
      const fieldVal = getNoteFieldValue(note, containsAllFn[1], props, formulas, depth + 1).toLowerCase();
      const needles = splitTopLevelByChar(containsAllFn[2], ',')
        .map((a) => stripBaseQuote(a).toLowerCase())
        .filter(Boolean);
      return needles.every((n) => fieldVal.includes(n));
    }

    // field.startsWith("...")
    const startsFn = expr.match(/^([A-Za-z0-9_.-]+)\.startsWith\((.+)\)$/i);
    if (startsFn) {
      const fieldVal = getNoteFieldValue(note, startsFn[1], props, formulas, depth + 1).toLowerCase();
      const needle = stripBaseQuote(startsFn[2]).toLowerCase();
      return fieldVal.startsWith(needle);
    }

    // field.endsWith("...")
    const endsFn = expr.match(/^([A-Za-z0-9_.-]+)\.endsWith\((.+)\)$/i);
    if (endsFn) {
      const fieldVal = getNoteFieldValue(note, endsFn[1], props, formulas, depth + 1).toLowerCase();
      const needle = stripBaseQuote(endsFn[2]).toLowerCase();
      return fieldVal.endsWith(needle);
    }

    // field.contains("...")
    const containsFn = expr.match(/^([A-Za-z0-9_.-]+)\.contains\((.+)\)$/i);
    if (containsFn) {
      const fieldVal = getNoteFieldValue(note, containsFn[1], props, formulas, depth + 1).toLowerCase();
      const needle = stripBaseQuote(containsFn[2]).toLowerCase();
      return fieldVal.includes(needle);
    }

    // Comparisons ==, !=, >=, <=, >, <
    const cmpMatch = expr.match(/^([A-Za-z0-9_.-]+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
    if (cmpMatch) {
      const [, fieldKey, op, rawRhs] = cmpMatch;
      const lhs = getNoteFieldValue(note, fieldKey, props, formulas, depth + 1).trim();
      const rawRhsTrim = rawRhs.trim();
      if (rawRhsTrim === 'null' || rawRhsTrim === '~') {
        if (op === '==') return lhs === '';
        if (op === '!=') return lhs !== '';
      }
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
    const val = getNoteFieldValue(note, expr, props, formulas, depth + 1).trim();
    return Boolean(val) && val.toLowerCase() !== 'false';
  };

  const res = evalPositive();
  return negated ? !res : res;
}

export function evaluateBaseFilterNode(
  filterNode: unknown,
  note: ObsidianNoteRecord,
  props: FrontmatterProperty[],
  formulas: Record<string, string> = {}
): boolean {
  if (filterNode === null || filterNode === undefined) return true;
  if (typeof filterNode === 'string') {
    return evalExpressionString(filterNode, note, props, formulas);
  }
  if (Array.isArray(filterNode)) {
    return filterNode.every((item) => evaluateBaseFilterNode(item, note, props, formulas));
  }
  if (typeof filterNode === 'object') {
    const obj = filterNode as Record<string, unknown>;
    if ('and' in obj && Array.isArray(obj.and)) {
      return obj.and.every((item) => evaluateBaseFilterNode(item, note, props, formulas));
    }
    if ('or' in obj && Array.isArray(obj.or)) {
      return obj.or.some((item) => evaluateBaseFilterNode(item, note, props, formulas));
    }
    if ('not' in obj) {
      if (Array.isArray(obj.not)) {
        return !obj.not.some((item) => evaluateBaseFilterNode(item, note, props, formulas));
      }
      return !evaluateBaseFilterNode(obj.not, note, props, formulas);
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
  const clean = colKey
    .replace(/^formula\./i, '')
    .replace(/^note\./i, '')
    .replace(/^file\./i, '')
    .replace(/_/g, ' ');
  if (clean === 'mtime') return 'Updated';
  if (clean === 'name') return 'Name';
  if (clean === 'folder') return 'Folder';
  if (clean === 'tags') return 'Tags';
  if (clean === 'links') return 'Links';
  if (clean === 'words') return 'Words';
  if (clean === 'path') return 'Path';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}
