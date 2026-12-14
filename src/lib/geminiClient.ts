import { GoogleGenAI } from '@google/genai';
import { DocBlock } from '../types/workspace';
import { uid } from './googleWorkspaceApi';
import {
  isMarkdownTableRow,
  isMarkdownTableSeparator,
  parseMarkdownTable,
  serializeMarkdownTable,
} from './markdownTable';

const GEMINI_API_KEY_STORAGE = 'folio_gemini_api_key_v1';
const GEMINI_MODEL_STORAGE = 'folio_gemini_model_v1';

export const OPEN_GEMINI_SETTINGS_EVENT = 'folio:open-gemini-settings';
export const GEMINI_CONFIG_CHANGED_EVENT = 'folio:gemini-config-changed';

export interface GeminiModelOption {
  id: string;
  label: string;
  description: string;
}

export const GEMINI_MODEL_OPTIONS: GeminiModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    description: 'Fast, balanced default for writing & workspace tasks',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    description: 'Efficient frontier reasoning for research & planning',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    description: 'Frontier intelligence with fast completion',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    description: 'Deepest reasoning for complex specs & analysis',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    description: 'Fastest, lowest-cost option for quick edits',
  },
];

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

function notifyConfigChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GEMINI_CONFIG_CHANGED_EVENT));
  }
}

export function requestOpenGeminiSettings(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_GEMINI_SETTINGS_EVENT));
  }
}

export function getStoredGeminiApiKey(): string {
  try {
    const stored = localStorage.getItem(GEMINI_API_KEY_STORAGE);
    if (stored && stored.trim()) {
      return stored.trim();
    }
  } catch {
    // Ignore localStorage access errors
  }

  const envKey = (
    import.meta as unknown as { env?: Record<string, string | undefined> }
  ).env?.VITE_GEMINI_API_KEY;
  return typeof envKey === 'string' ? envKey.trim() : '';
}

export function hasStoredLocalGeminiKey(): boolean {
  try {
    return Boolean(localStorage.getItem(GEMINI_API_KEY_STORAGE)?.trim());
  } catch {
    return false;
  }
}

export function saveGeminiApiKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  try {
    if (trimmed) {
      localStorage.setItem(GEMINI_API_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GEMINI_API_KEY_STORAGE);
    }
  } catch {
    // Ignore localStorage quota errors
  }
  notifyConfigChanged();
}

export function clearGeminiApiKey(): void {
  try {
    localStorage.removeItem(GEMINI_API_KEY_STORAGE);
  } catch {
    // Ignore localStorage errors
  }
  notifyConfigChanged();
}

export function getStoredGeminiModel(): string {
  try {
    const stored = localStorage.getItem(GEMINI_MODEL_STORAGE)?.trim();
    if (stored && GEMINI_MODEL_OPTIONS.some((m) => m.id === stored)) {
      return stored;
    }
  } catch {
    // Ignore localStorage errors
  }
  return DEFAULT_GEMINI_MODEL;
}

export function saveGeminiModel(modelId: string): void {
  try {
    localStorage.setItem(GEMINI_MODEL_STORAGE, modelId);
  } catch {
    // Ignore localStorage errors
  }
  notifyConfigChanged();
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '••••••••';
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

export class MissingGeminiKeyError extends Error {
  constructor() {
    super('Add your Gemini API key in Settings to use AI features.');
    this.name = 'MissingGeminiKeyError';
  }
}

export function formatGeminiError(err: unknown): string {
  if (err instanceof MissingGeminiKeyError) {
    return err.message;
  }
  if (err instanceof Error) {
    const msg = err.message || 'Gemini request failed.';
    if (/abort/i.test(err.name) || /aborted/i.test(msg)) {
      return 'Generation cancelled.';
    }
    if (/401|403|api key not valid|permission_denied|unauthenticated/i.test(msg)) {
      return 'Invalid or unauthorized Gemini API key. Check your key in Gemini Settings.';
    }
    if (/429|quota|resource_exhausted|rate limit/i.test(msg)) {
      return 'Gemini API rate limit or quota reached. Wait a moment or switch to Gemini 3.5 Flash-Lite.';
    }
    return msg;
  }
  return 'Gemini request failed. Please try again.';
}

export interface GeminiImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  base64Data: string;
  previewUrl: string;
}

export function readImageFileAsAttachment(file: File): Promise<GeminiImageAttachment> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error(`"${file.name}" is not a supported image file.`));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error(`"${file.name}" exceeds the 15 MB image limit.`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error(`Invalid image data in "${file.name}".`));
        return;
      }
      const header = dataUrl.slice(0, commaIdx);
      const mimeMatch = header.match(/^data:([^;]+);base64$/i);
      const mimeType = mimeMatch?.[1] || file.type || 'image/png';
      const base64Data = dataUrl.slice(commaIdx + 1);
      resolve({
        id: uid('img'),
        name: file.name || 'image.png',
        mimeType,
        base64Data,
        previewUrl: dataUrl,
      });
    };
    reader.readAsDataURL(file);
  });
}

export interface RunGeminiOptions {
  prompt: string;
  images?: GeminiImageAttachment[];
  systemInstruction?: string;
  previousInteractionId?: string;
  model?: string;
  apiKeyOverride?: string;
  onChunk?: (accumulatedText: string) => void;
  signal?: AbortSignal;
}

export interface RunGeminiResult {
  text: string;
  interactionId?: string;
}

/**
 * Runs a Gemini text interaction using the user's saved API key.
 * Streams incremental text chunks when `onChunk` is provided.
 */
export async function runGeminiInteraction({
  prompt,
  images,
  systemInstruction,
  previousInteractionId,
  model,
  apiKeyOverride,
  onChunk,
  signal,
}: RunGeminiOptions): Promise<RunGeminiResult> {
  const apiKey = (apiKeyOverride ?? getStoredGeminiApiKey()).trim();
  if (!apiKey) {
    throw new MissingGeminiKeyError();
  }

  const resolvedModel = model || getStoredGeminiModel();
  const client = new GoogleGenAI({ apiKey });

  const inputPayload =
    images && images.length > 0
      ? [
          { type: 'text' as const, text: prompt },
          ...images.map((img) => ({
            type: 'image' as const,
            data: img.base64Data,
            mime_type: img.mimeType,
          })),
        ]
      : prompt;

  if (onChunk) {
    const stream = await client.interactions.create(
      {
        model: resolvedModel,
        input: inputPayload,
        system_instruction: systemInstruction,
        previous_interaction_id: previousInteractionId,
        stream: true,
      },
      signal ? { signal } : undefined
    );

    let accumulated = '';
    let interactionId: string | undefined;

    for await (const event of stream) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (
        event.event_type === 'interaction.created' ||
        event.event_type === 'interaction.completed'
      ) {
        if (event.interaction?.id) {
          interactionId = event.interaction.id;
        }
      } else if (
        event.event_type === 'step.delta' &&
        event.delta?.type === 'text' &&
        typeof event.delta.text === 'string'
      ) {
        accumulated += event.delta.text;
        onChunk(accumulated);
      }
    }

    return { text: accumulated.trim(), interactionId };
  }

  const interaction = await client.interactions.create(
    {
      model: resolvedModel,
      input: inputPayload,
      system_instruction: systemInstruction,
      previous_interaction_id: previousInteractionId,
    },
    signal ? { signal } : undefined
  );

  return {
    text: (interaction.output_text || '').trim(),
    interactionId: interaction.id,
  };
}

/**
 * Serializes Folio DocBlocks into readable Markdown-like text for AI context.
 */
export function docBlocksToPlainText(blocks: DocBlock[]): string {
  return blocks
    .map((block) => {
      const content = block.content.trim();
      switch (block.type) {
        case 'h1':
          return content ? `# ${content}` : '';
        case 'h2':
          return content ? `## ${content}` : '';
        case 'h3':
          return content ? `### ${content}` : '';
        case 'todo':
          return content ? `- [${block.checked ? 'x' : ' '}] ${content}` : '';
        case 'bullet':
          return content ? `- ${content}` : '';
        case 'numbered':
          return content ? `1. ${content}` : '';
        case 'quote':
          return content ? `> ${content}` : '';
        case 'callout':
          return content ? `Note: ${content}` : '';
        case 'code':
          return content ? `\`\`\`\n${content}\n\`\`\`` : '';
        case 'base':
          return content ? `\`\`\`base\n${content}\n\`\`\`` : '';
        case 'query':
          return content ? `\`\`\`query\n${content}\n\`\`\`` : '';
        case 'divider':
          return '---';
        case 'table':
          return content;
        case 'page':
          return content ? `[Sub-page: ${content}]` : '';
        default:
          return content;
      }
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Converts Markdown output from Gemini into Folio DocBlock items.
 */
export function markdownToDocBlocks(markdown: string): DocBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const result: DocBlock[] = [];
  let inCodeBlock = false;
  let codeLang = '';
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      if (inCodeBlock) {
        result.push({
          id: uid('blk'),
          type: codeLang === 'base' ? 'base' : codeLang === 'query' ? 'query' : 'code',
          content: codeLines.join('\n'),
        });
        codeLines = [];
        codeLang = '';
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
        codeLang = trimmed.slice(3).trim().toLowerCase();
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(rawLine);
      continue;
    }

    if (!trimmed) {
      continue;
    }

    if (
      isMarkdownTableRow(trimmed) &&
      i + 1 < lines.length &&
      isMarkdownTableSeparator(lines[i + 1].trim())
    ) {
      const tableLines: string[] = [trimmed, lines[i + 1].trim()];
      i += 2;
      while (i < lines.length && isMarkdownTableRow(lines[i].trim())) {
        tableLines.push(lines[i].trim());
        i++;
      }
      i--;
      const parsed = parseMarkdownTable(tableLines.join('\n'));
      result.push({
        id: uid('blk'),
        type: 'table',
        content: serializeMarkdownTable(parsed.headers, parsed.rows),
      });
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      result.push({ id: uid('blk'), type: 'divider', content: '' });
      continue;
    }

    if (trimmed.startsWith('### ')) {
      result.push({
        id: uid('blk'),
        type: 'h3',
        content: trimmed.slice(4).trim(),
      });
      continue;
    }
    if (trimmed.startsWith('## ')) {
      result.push({
        id: uid('blk'),
        type: 'h2',
        content: trimmed.slice(3).trim(),
      });
      continue;
    }
    if (trimmed.startsWith('# ')) {
      result.push({
        id: uid('blk'),
        type: 'h1',
        content: trimmed.slice(2).trim(),
      });
      continue;
    }

    const todoMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+\[( |x|X)\]\s+(.*)$/);
    if (todoMatch) {
      result.push({
        id: uid('blk'),
        type: 'todo',
        checked: todoMatch[1].toLowerCase() === 'x',
        content: todoMatch[2].trim(),
      });
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bulletMatch) {
      result.push({
        id: uid('blk'),
        type: 'bullet',
        content: bulletMatch[1].trim(),
      });
      continue;
    }

    const numberedMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (numberedMatch) {
      result.push({
        id: uid('blk'),
        type: 'numbered',
        content: numberedMatch[1].trim(),
      });
      continue;
    }

    if (trimmed.startsWith('> ')) {
      result.push({
        id: uid('blk'),
        type: 'quote',
        content: trimmed.slice(2).trim(),
      });
      continue;
    }

    result.push({
      id: uid('blk'),
      type: 'paragraph',
      content: trimmed,
    });
  }

  if (inCodeBlock && codeLines.length > 0) {
    result.push({
      id: uid('blk'),
      type: 'code',
      content: codeLines.join('\n'),
    });
  }

  return result.length > 0
    ? result
    : [{ id: uid('blk'), type: 'paragraph', content: markdown.trim() }];
}

/**
 * Extracts task titles from bullet/checkbox/numbered lines in an AI response.
 */
export function extractTaskTitlesFromMarkdown(markdown: string): string[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const titles: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const match =
      trimmed.match(/^(?:[-*+]|\d+\.)\s+\[(?: |x|X)\]\s+(.*)$/) ||
      trimmed.match(/^(?:[-*+]|\d+\.)\s+(.*)$/);
    if (match) {
      const cleaned = match[1].replace(/\*\*/g, '').trim();
      if (cleaned) {
        titles.push(cleaned);
      }
    }
  }

  return titles.slice(0, 20);
}
