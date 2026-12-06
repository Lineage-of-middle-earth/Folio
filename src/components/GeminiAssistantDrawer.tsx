import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Copy,
  FilePlus2,
  KeyRound,
  ListPlus,
  Loader2,
  Plus,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  GEMINI_CONFIG_CHANGED_EVENT,
  extractTaskTitlesFromMarkdown,
  formatGeminiError,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  runGeminiInteraction,
} from '../lib/geminiClient';

export interface WorkspaceAssistantContext {
  label: string;
  summary: string;
  canInsertToPage: boolean;
  insertTargetLabel?: string;
  canCreateProjectTasks: boolean;
  projectTitle?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
}

interface GeminiAssistantDrawerProps {
  isOpen: boolean;
  context: WorkspaceAssistantContext;
  onClose: () => void;
  onOpenSettings: () => void;
  onInsertReplyToPage?: (markdown: string) => void;
  onCreateTasksFromReply?: (titles: string[]) => void;
  onSaveReplyAsNewPage?: (title: string, markdown: string) => void;
}

const STARTER_PROMPTS = [
  'Summarize what is currently open and highlight the key priorities.',
  'Turn this into a clear list of next-step action items (- [ ] ...).',
  'Spot any gaps, risks, or unclear parts and suggest improvements.',
  'Draft a concise status update based on these notes and tasks.',
];

export const GeminiAssistantDrawer: React.FC<GeminiAssistantDrawerProps> = ({
  isOpen,
  context,
  onClose,
  onOpenSettings,
  onInsertReplyToPage,
  onCreateTasksFromReply,
  onSaveReplyAsNewPage,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [includeContext, setIncludeContext] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [lastInteractionId, setLastInteractionId] = useState<string | undefined>(
    undefined
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [hasKey, setHasKey] = useState(() => Boolean(getStoredGeminiApiKey()));
  const [activeModel, setActiveModel] = useState(() => getStoredGeminiModel());

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const syncConfig = () => {
      setHasKey(Boolean(getStoredGeminiApiKey()));
      setActiveModel(getStoredGeminiModel());
    };
    syncConfig();
    window.addEventListener(GEMINI_CONFIG_CHANGED_EVENT, syncConfig);
    return () => window.removeEventListener(GEMINI_CONFIG_CHANGED_EVENT, syncConfig);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setHasKey(Boolean(getStoredGeminiApiKey()));
      setActiveModel(getStoredGeminiModel());
      setTimeout(() => textareaRef.current?.focus(), 80);
    } else {
      abortRef.current?.abort();
    }
  }, [isOpen]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  const handleResetChat = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setMessages([]);
    setLastInteractionId(undefined);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const sendMessage = async (promptText: string) => {
    const cleanPrompt = promptText.trim();
    if (!cleanPrompt || isStreaming) return;

    if (!getStoredGeminiApiKey()) {
      onOpenSettings();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now() + 1}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: cleanPrompt },
      { id: assistantMsgId, role: 'assistant', text: '' },
    ]);
    setInput('');
    setIsStreaming(true);

    const systemInstruction = [
      'You are the Gemini Workspace Assistant inside Folio (a personal Notion + Google Workspace + Obsidian + Daily Planner app).',
      'Be concise, practical, and structured. When suggesting tasks or action items, format them as Markdown bullet or checklist items (- [ ] ...).',
    ].join(' ');

    const fullPrompt =
      includeContext && context.summary.trim()
        ? `Workspace context (${context.label}):\n${context.summary.slice(0, 16000)}\n\nUser request:\n${cleanPrompt}`
        : cleanPrompt;

    try {
      const result = await runGeminiInteraction({
        prompt: fullPrompt,
        systemInstruction,
        previousInteractionId: lastInteractionId,
        onChunk: (accumulated) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, text: accumulated } : m
            )
          );
        },
        signal: controller.signal,
      });

      if (result.interactionId) {
        setLastInteractionId(result.interactionId);
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, text: result.text || 'No response generated.' }
            : m
        )
      );
    } catch (err) {
      if (controller.signal.aborted) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId && !m.text
              ? { ...m, text: 'Generation stopped.', isError: true }
              : m
          )
        );
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, text: formatGeminiError(err), isError: true }
              : m
          )
        );
      }
    } finally {
      setIsStreaming(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/25 backdrop-blur-[1px]">
          <div className="flex-1" onClick={onClose} />
          <motion.aside
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 40 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="flex h-full w-full max-w-[460px] flex-col border-l border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-[#191918]"
            aria-label="Gemini Workspace Assistant"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="truncate font-display text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                    Gemini Assistant
                  </div>
                  <div className="truncate font-mono text-[10px] text-neutral-500 dark:text-neutral-400">
                    {activeModel}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetChat}
                    className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                    title="New chat"
                    aria-label="New chat"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                  title="Gemini API key & model settings"
                  aria-label="Gemini settings"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                  aria-label="Close assistant"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Context Bar */}
            <div className="flex items-center justify-between gap-2 border-b border-neutral-100 bg-[#F8F8F7] px-4 py-2 dark:border-neutral-800/80 dark:bg-[#20201E]">
              <button
                type="button"
                onClick={() => setIncludeContext((prev) => !prev)}
                className="flex min-w-0 items-center gap-2 text-left text-xs"
                title="Toggle passing current workspace context to Gemini"
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    includeContext
                      ? 'bg-emerald-500'
                      : 'bg-neutral-300 dark:bg-neutral-600'
                  }`}
                />
                <span className="truncate text-neutral-600 dark:text-neutral-300">
                  {includeContext ? `Context: ${context.label}` : 'Context paused'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setIncludeContext((prev) => !prev)}
                className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {includeContext ? 'Disable' : 'Enable'}
              </button>
            </div>

            {/* Missing API Key Banner */}
            {!hasKey && (
              <div className="m-4 flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <div className="flex items-center gap-2 font-medium">
                  <KeyRound className="h-4 w-4 shrink-0" />
                  <span>Add your Gemini API key to start</span>
                </div>
                <p className="text-[11px] leading-relaxed opacity-90">
                  Your key stays in this browser&apos;s localStorage and connects directly to Google Gemini.
                </p>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="self-start rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  Configure Gemini Key
                </button>
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {messages.length === 0 ? (
                <div className="space-y-4 pt-2">
                  <div className="space-y-1">
                    <h3 className="font-display text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      Ask Gemini about your workspace
                    </h3>
                    <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                      Chat across your active project, pages, tasks, Daily Planner, or Obsidian notes, and turn replies directly into blocks or tasks.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                      Quick prompts
                    </div>
                    {STARTER_PROMPTS.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => void sendMessage(starter)}
                        className="flex w-full items-start gap-2 rounded-xl border border-neutral-200 bg-[#F8F8F7] px-3 py-2.5 text-left text-xs text-neutral-700 transition-colors hover:border-blue-300 hover:bg-blue-50/40 dark:border-neutral-800 dark:bg-[#20201E] dark:text-neutral-200 dark:hover:border-blue-800 dark:hover:bg-blue-950/20"
                      >
                        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        <span>{starter}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const isLastAssistant =
                    msg.role === 'assistant' && idx === messages.length - 1;
                  const extractedTasks =
                    msg.role === 'assistant' && !msg.isError && msg.text
                      ? extractTaskTitlesFromMarkdown(msg.text)
                      : [];

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1.5 ${
                        msg.role === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-neutral-900 text-white dark:bg-blue-600'
                            : msg.isError
                            ? 'border border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300'
                            : 'border border-neutral-200 bg-[#F8F8F7] text-neutral-800 dark:border-neutral-800 dark:bg-[#20201E] dark:text-neutral-200'
                        }`}
                      >
                        {msg.role === 'assistant' &&
                        !msg.text &&
                        isStreaming &&
                        isLastAssistant ? (
                          <span className="inline-flex items-center gap-2 text-neutral-500 dark:text-neutral-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                            <span>Thinking...</span>
                          </span>
                        ) : (
                          <div className="whitespace-pre-wrap break-words">
                            {msg.text}
                          </div>
                        )}
                      </div>

                      {/* Reply Actions */}
                      {msg.role === 'assistant' &&
                        !msg.isError &&
                        msg.text &&
                        !(isStreaming && isLastAssistant) && (
                          <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                            <button
                              type="button"
                              onClick={() => void handleCopy(msg.id, msg.text)}
                              className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                            >
                              {copiedId === msg.id ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                            </button>

                            {context.canInsertToPage && onInsertReplyToPage && (
                              <button
                                type="button"
                                onClick={() => onInsertReplyToPage(msg.text)}
                                className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                                title={`Append to ${context.insertTargetLabel || 'active page'}`}
                              >
                                <Plus className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                                <span>Insert in page</span>
                              </button>
                            )}

                            {context.canCreateProjectTasks &&
                              onCreateTasksFromReply &&
                              extractedTasks.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onCreateTasksFromReply(extractedTasks)
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                                  title={`Add ${extractedTasks.length} tasks to ${context.projectTitle || 'project'}`}
                                >
                                  <ListPlus className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                  <span>Add {extractedTasks.length} tasks</span>
                                </button>
                              )}

                            {onSaveReplyAsNewPage && (
                              <button
                                type="button"
                                onClick={() => {
                                  const firstHeading = msg.text
                                    .split('\n')[0]
                                    .replace(/^#+\s*/, '')
                                    .slice(0, 48)
                                    .trim();
                                  onSaveReplyAsNewPage(
                                    firstHeading || 'Gemini Note',
                                    msg.text
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#20201E] dark:text-neutral-300 dark:hover:bg-neutral-800"
                              >
                                <FilePlus2 className="h-3 w-3 text-neutral-500" />
                                <span>Save as page</span>
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                  );
                })
              )}
              <div ref={scrollEndRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
              className="border-t border-neutral-200 p-3 dark:border-neutral-800"
            >
              <div className="flex items-end gap-2 rounded-xl border border-neutral-200 bg-[#F8F8F7] p-2 focus-within:border-blue-500 dark:border-neutral-700 dark:bg-[#20201E]">
                <textarea
                  ref={textareaRef}
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void sendMessage(input);
                    }
                  }}
                  placeholder="Ask Gemini about your workspace... (Enter to send)"
                  className="max-h-32 min-h-[40px] flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-100"
                />
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                    title="Stop generating"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim()}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-900 text-white transition-colors hover:bg-neutral-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500"
                    aria-label="Send prompt"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </form>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
