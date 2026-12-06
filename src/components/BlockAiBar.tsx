import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  KeyRound,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { DocBlock } from '../types/workspace';
import {
  docBlocksToPlainText,
  formatGeminiError,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  markdownToDocBlocks,
  requestOpenGeminiSettings,
  runGeminiInteraction,
} from '../lib/geminiClient';

interface BlockAiBarProps {
  blocks: DocBlock[];
  targetBlock: DocBlock;
  documentTitle?: string;
  onInsertBlocks: (newBlocks: DocBlock[]) => void;
  onReplaceBlock: (newBlocks: DocBlock[]) => void;
  onClose: () => void;
}

interface QuickPromptAction {
  label: string;
  prompt: string;
  mode: 'replace' | 'insert';
}

export const BlockAiBar: React.FC<BlockAiBarProps> = ({
  blocks,
  targetBlock,
  documentTitle,
  onInsertBlocks,
  onReplaceBlock,
  onClose,
}) => {
  const [prompt, setPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preferredApplyMode, setPreferredApplyMode] = useState<'replace' | 'insert'>(
    targetBlock.content.trim() ? 'replace' : 'insert'
  );
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const hasBlockText = targetBlock.content.trim().length > 0;
  const hasApiKey = Boolean(getStoredGeminiApiKey());

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const quickActions: QuickPromptAction[] = hasBlockText
    ? [
        {
          label: 'Improve writing',
          prompt: 'Improve clarity, flow, and tone of the target block while preserving its meaning.',
          mode: 'replace',
        },
        {
          label: 'Make shorter',
          prompt: 'Make the target block concise and punchy without losing key facts.',
          mode: 'replace',
        },
        {
          label: 'Expand',
          prompt: 'Expand on the target block with clear supporting details or structure.',
          mode: 'replace',
        },
        {
          label: 'Fix grammar',
          prompt: 'Fix spelling, grammar, and punctuation in the target block.',
          mode: 'replace',
        },
        {
          label: 'Summarize page',
          prompt: 'Summarize the entire page into a brief bulleted overview.',
          mode: 'insert',
        },
        {
          label: 'Extract to-dos',
          prompt: 'Extract concrete next steps from this page as a Markdown checklist (- [ ] ...).',
          mode: 'insert',
        },
      ]
    : [
        {
          label: 'Summarize page',
          prompt: 'Summarize the entire page into a brief bulleted overview.',
          mode: 'insert',
        },
        {
          label: 'Extract to-dos',
          prompt: 'Extract concrete action items from this page as a Markdown checklist (- [ ] ...).',
          mode: 'insert',
        },
        {
          label: 'Draft outline',
          prompt: 'Draft a clean section outline with headings and bullet points that fits this page.',
          mode: 'insert',
        },
        {
          label: 'Brainstorm ideas',
          prompt: 'Brainstorm 5 practical ideas or next steps related to this page.',
          mode: 'insert',
        },
      ];

  const runPrompt = async (
    instruction: string,
    applyMode: 'replace' | 'insert' = preferredApplyMode
  ) => {
    const cleanInstruction = instruction.trim();
    if (!cleanInstruction) return;

    if (!getStoredGeminiApiKey()) {
      setError('No Gemini API key configured yet.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPreferredApplyMode(applyMode);
    setIsLoading(true);
    setError(null);
    setOutput('');

    const pageContext = docBlocksToPlainText(blocks);
    const systemInstruction = [
      'You are an inline writing assistant inside Folio, a clean block-based workspace.',
      'Return only the requested content formatted in clean Markdown (headings, bullets, - [ ] todos, quotes, or code blocks) with no conversational preamble.',
    ].join(' ');

    const userInput = [
      documentTitle ? `Document title: ${documentTitle}` : '',
      pageContext ? `Full page context:\n${pageContext.slice(0, 12000)}` : '',
      hasBlockText ? `Target block (${targetBlock.type}):\n${targetBlock.content}` : '',
      `Instruction: ${cleanInstruction}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const result = await runGeminiInteraction({
        prompt: userInput,
        systemInstruction,
        onChunk: (text) => setOutput(text),
        signal: controller.signal,
      });
      setOutput(result.text);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(formatGeminiError(err));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setIsLoading(false);
  };

  const handleApply = (mode: 'replace' | 'insert') => {
    const trimmed = output.trim();
    if (!trimmed) return;
    const generatedBlocks = markdownToDocBlocks(trimmed);
    if (mode === 'replace') {
      onReplaceBlock(generatedBlocks);
    } else {
      onInsertBlocks(generatedBlocks);
    }
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: -4, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.99 }}
      transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
      className="my-2 rounded-xl border border-blue-200/80 bg-[#F8FAFF] p-3 shadow-md dark:border-blue-900/60 dark:bg-[#1D222B]"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-300">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Gemini AI</span>
          <span className="font-mono text-[10px] font-normal text-neutral-500 dark:text-neutral-400">
            · {getStoredGeminiModel()}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={requestOpenGeminiSettings}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-neutral-500 transition-colors hover:bg-neutral-200/60 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
            title="Gemini API key & model settings"
          >
            <KeyRound className="h-3 w-3" />
            <span>{hasApiKey ? 'Settings' : 'Set API Key'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-neutral-400 hover:bg-neutral-200/60 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            aria-label="Close Gemini inline prompt"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runPrompt(prompt, hasBlockText ? 'replace' : 'insert');
        }}
        className="flex items-center gap-2"
      >
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder={
            hasBlockText
              ? 'Ask Gemini to edit this block or write below...'
              : 'Ask Gemini to write, summarize this page, or create to-dos...'
          }
          className="min-w-0 flex-1 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs text-neutral-900 outline-none focus:border-blue-500 dark:border-neutral-700 dark:bg-[#16181D] dark:text-neutral-100"
        />
        {isLoading ? (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
          >
            <Square className="h-3 w-3 fill-current" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={!prompt.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-45"
          >
            <Send className="h-3 w-3" />
            <span>Run</span>
          </button>
        )}
      </form>

      {/* Quick Action Chips */}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {quickActions.map((action) => (
          <button
            key={action.label}
            type="button"
            disabled={isLoading}
            onClick={() => {
              setPrompt(action.prompt);
              void runPrompt(action.prompt, action.mode);
            }}
            className="rounded-full border border-neutral-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-neutral-600 transition-colors hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 dark:border-neutral-700 dark:bg-[#16181D] dark:text-neutral-300 dark:hover:border-blue-700 dark:hover:text-blue-300"
          >
            {action.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <span>{error}</span>
          {!hasApiKey && (
            <button
              type="button"
              onClick={requestOpenGeminiSettings}
              className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-500"
            >
              Add Gemini Key
            </button>
          )}
        </div>
      )}

      {(isLoading || output) && (
        <div className="mt-2.5 space-y-2 rounded-lg border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-[#16181D]">
          {isLoading && !output ? (
            <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
              <span>Gemini is writing...</span>
            </div>
          ) : (
            <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-neutral-800 dark:text-neutral-200">
              {output}
            </pre>
          )}

          {!isLoading && output && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleApply(hasBlockText ? preferredApplyMode : 'replace')
                  }
                  className="inline-flex items-center gap-1 rounded-md bg-neutral-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-neutral-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Check className="h-3 w-3" />
                  <span>
                    {hasBlockText && preferredApplyMode === 'replace'
                      ? 'Replace block'
                      : hasBlockText
                      ? 'Insert below'
                      : 'Insert here'}
                  </span>
                </button>

                {hasBlockText && (
                  <button
                    type="button"
                    onClick={() =>
                      handleApply(
                        preferredApplyMode === 'replace' ? 'insert' : 'replace'
                      )
                    }
                    className="rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                  >
                    {preferredApplyMode === 'replace'
                      ? 'Insert below instead'
                      : 'Replace block instead'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void runPrompt(prompt, preferredApplyMode)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md px-2 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
};
