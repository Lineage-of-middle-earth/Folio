export interface ParsedMarkdownTable {
  headers: string[];
  rows: string[][];
}

export function isMarkdownTableRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes('|')) return false;
  return trimmed.startsWith('|') || trimmed.split('|').length >= 2;
}

export function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || (!trimmed.includes('|') && !trimmed.includes('-'))) return false;
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = stripped.split('|').map((c) => c.trim());
  const minDashPattern = trimmed.includes('|') ? /^:?-{1,}:?$/ : /^:?-{2,}:?$/;
  return cells.length >= 1 && cells.every((c) => minDashPattern.test(c));
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  // Split on unescaped pipes
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseMarkdownTable(content: string): ParsedMarkdownTable {
  const lines = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { headers: ['Column 1', 'Column 2'], rows: [['', '']] };
  }

  const headers = splitMarkdownTableRow(lines[0]);
  const hasSep = lines.length > 1 && isMarkdownTableSeparator(lines[1]);
  const startRowIdx = hasSep ? 2 : 1;
  const colCount = Math.max(
    headers.length,
    ...lines.slice(startRowIdx).map((l) => splitMarkdownTableRow(l).length),
    1
  );

  const normHeaders = Array.from({ length: colCount }, (_, i) => headers[i] ?? '');
  const rawRows = lines.slice(startRowIdx).map((l) => {
    const cells = splitMarkdownTableRow(l);
    return Array.from({ length: colCount }, (_, i) => cells[i] ?? '');
  });

  return {
    headers: normHeaders,
    rows: rawRows.length > 0 ? rawRows : [Array.from({ length: colCount }, () => '')],
  };
}

export function serializeMarkdownTable(headers: string[], rows: string[][]): string {
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const sanitizeCell = (val: string) =>
    (val || '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
  const formatRow = (cells: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => sanitizeCell(cells[i] ?? '')).join(' | ')} |`;
  const sepRow = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;

  return [formatRow(headers), sepRow, ...rows.map(formatRow)].join('\n');
}

export const STARTER_MARKDOWN_TABLE = serializeMarkdownTable(
  ['Column 1', 'Column 2'],
  [
    ['', ''],
    ['', ''],
  ]
);
