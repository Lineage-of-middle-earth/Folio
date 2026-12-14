import { IS_ARTIFACT, FULL_APP_URL } from '../lib/artifactMode';
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  FilePlus2,
  ImagePlus,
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
  GEMINI_MODEL_OPTIONS,
  GeminiImageAttachment,
  extractTaskTitlesFromMarkdown,
  formatGeminiError,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  readImageFileAsAttachment,
  runGeminiInteraction,
  saveGeminiModel,
} from '../lib/geminiClient';
import { AssistantRichMessage } from './AssistantRichMessage';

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
  images?: GeminiImageAttachment[];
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

const MAX_IMAGES_PER_MESSAGE = 4;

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
  const [pendingImages, setPendingImages] = useState<GeminiImageAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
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
  const fileInputRef = useRef<HTMLInputElement>(null);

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
      setTimeout(() => textareaRef.current?.focus(), 120);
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
    setPendingImages([]);
    setAttachmentError(null);
    setLastInteractionId(undefined);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const addImageFiles = async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      setAttachmentError('Only image files (PNG, JPG, WebP, GIF) can be attached.');
      return;
    }

    const availableSlots = MAX_IMAGES_PER_MESSAGE - pendingImages.length;
    if (availableSlots <= 0) {
      setAttachmentError(`You can attach up to ${MAX_IMAGES_PER_MESSAGE} images per message.`);
      return;
    }

    setAttachmentError(null);
    const toProcess = imageFiles.slice(0, availableSlots);
    const loaded: GeminiImageAttachment[] = [];

    for (const file of toProcess) {
      try {
        loaded.push(await readImageFileAsAttachment(file));
      } catch (err) {
        setAttachmentError(
          err instanceof Error ? err.message : 'Failed to attach image.'
        );
      }
    }

    if (loaded.length > 0) {
      setPendingImages((prev) =>
        [...prev, ...loaded].slice(0, MAX_IMAGES_PER_MESSAGE)
      );
    }
  };

  const removePendingImage = (id: string) => {
    setPendingImages((prev) => prev.filter((img) => img.id !== id));
    setAttachmentError(null);
  };

  const sendMessage = async (
    promptText: string,
    overrideImages?: GeminiImageAttachment[]
  ) => {
    const attached = overrideImages ?? pendingImages;
    const cleanPrompt =
      promptText.trim() || (attached.length > 0 ? 'Analyze the attached image(s).' : '');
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
      {
        id: userMsgId,
        role: 'user',
        text: cleanPrompt,
        images: attached.length > 0 ? attached : undefined,
      },
      { id: assistantMsgId, role: 'assistant', text: '' },
    ]);
    setInput('');
    if (!overrideImages) {
      setPendingImages([]);
    }
    setAttachmentError(null);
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
        images: attached,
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
    <motion.div
      initial={false}
      animate={{
        width: isOpen ? 392 : 0,
        opacity: isOpen ? 1 : 0,
      }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="h-screen shrink-0 overflow-hidden max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:max-w-[100vw]"
      inert={!isOpen}
      aria-hidden={!isOpen}
    >
      <aside
        onDragOver={(e) => {
          if (e.dataTransfer?.types.includes('Files')) {
            e.preventDefault();
            setIsDraggingOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDraggingOver(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          const files = Array.from(e.dataTransfer?.files || []);
          if (files.length > 0) {
            void addImageFiles(files);
          }
        }}
        className={`relative flex h-screen w-[392px] max-w-[100vw] flex-col border-l border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[#191918] ${
          isDraggingOver ? 'ring-2 ring-inset ring-blue-500/70' : ''
        }`}
        aria-label="Gemini Workspace Assistant"
      >
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-neutral-200 px-3.5 dark:border-neutral-800">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate font-display text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Gemini Assistant
              </div>
              <select
                aria-label="Select Gemini model"
                value={activeModel}
                onChange={(e) => {
                  saveGeminiModel(e.target.value);
                  setActiveModel(e.target.value);
                }}
                className="max-w-[175px] cursor-pointer truncate bg-transparent font-mono text-[10px] text-neutral-500 outline-none hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
              >
                {GEMINI_MODEL_OPTIONS.map((opt) => (
                  <option
                    key={opt.id}
                    value={opt.id}
                    className="bg-white text-neutral-900 dark:bg-[#20201E] dark:text-neutral-100"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>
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
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-100 bg-[#F8F8F7] px-4 py-2 dark:border-neutral-800/80 dark:bg-[#20201E]">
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
        {IS_ARTIFACT && (
          <div className="m-4 flex shrink-0 flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <span className="font-medium">Gemini isn&apos;t available in this preview</span>
            <p className="text-[11px] leading-relaxed opacity-90">
              The preview can&apos;t reach Google, so the assistant can&apos;t send messages here.
            </p>
            <a
              href={FULL_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="self-start font-medium text-blue-700 hover:underline dark:text-blue-300"
            >
              Use Gemini in the full app
            </a>
          </div>
        )}
        {!IS_ARTIFACT && !hasKey && (
          <div className="m-4 flex shrink-0 flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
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
                  Side-by-side workspace assistant
                </h3>
                <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Keep this panel open while editing tasks or docs. Attach screenshots or images, ask about your active view, and insert replies straight into your workspace.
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
                    onClick={() => void sendMessage(starter, [])}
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
                    {msg.images && msg.images.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {msg.images.map((img) => (
                          <img
                            key={img.id}
                            src={img.previewUrl}
                            alt={img.name}
                            className="h-20 w-20 rounded-lg border border-white/20 object-cover"
                          />
                        ))}
                      </div>
                    )}
                    {msg.role === 'assistant' &&
                    !msg.text &&
                    isStreaming &&
                    isLastAssistant ? (
                      <span className="inline-flex items-center gap-2 text-neutral-500 dark:text-neutral-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                        <span>Thinking...</span>
                      </span>
                    ) : msg.role === 'assistant' && !msg.isError ? (
                      <AssistantRichMessage
                        text={msg.text}
                        isStreaming={isStreaming && isLastAssistant}
                        canCreateProjectTasks={context.canCreateProjectTasks}
                        projectTitle={context.projectTitle}
                        onAddSelectedTasks={onCreateTasksFromReply}
                      />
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
          className="shrink-0 border-t border-neutral-200 p-3 dark:border-neutral-800"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) {
                void addImageFiles(files);
              }
              e.target.value = '';
            }}
          />

          {attachmentError && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <span>{attachmentError}</span>
              <button
                type="button"
                onClick={() => setAttachmentError(null)}
                className="shrink-0 text-red-500 hover:text-red-700"
                aria-label="Dismiss image error"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {pendingImages.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pendingImages.map((img) => (
                <div key={img.id} className="group relative">
                  <img
                    src={img.previewUrl}
                    alt={img.name}
                    className="h-14 w-14 rounded-lg border border-neutral-200 object-cover dark:border-neutral-700"
                  />
                  <button
                    type="button"
                    onClick={() => removePendingImage(img.id)}
                    className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-neutral-900 text-white shadow hover:bg-red-600 dark:bg-neutral-200 dark:text-neutral-900 dark:hover:bg-red-500 dark:hover:text-white"
                    aria-label={`Remove ${img.name}`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-1.5 rounded-xl border border-neutral-200 bg-[#F8F8F7] p-2 focus-within:border-blue-500 dark:border-neutral-700 dark:bg-[#20201E]">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isStreaming || pendingImages.length >= MAX_IMAGES_PER_MESSAGE}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              title="Attach image (or paste / drop)"
              aria-label="Attach image"
            >
              <ImagePlus className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items || []);
                const pastedImages = items
                  .filter((item) => item.type.startsWith('image/'))
                  .map((item) => item.getAsFile())
                  .filter((file): file is File => Boolean(file));
                if (pastedImages.length > 0) {
                  e.preventDefault();
                  void addImageFiles(pastedImages);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder="Ask Gemini or drop/paste an image..."
              className="max-h-32 min-h-[40px] flex-1 resize-none bg-transparent px-1 py-1 text-xs text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-100"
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
                disabled={!input.trim() && pendingImages.length === 0}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-900 text-white transition-colors hover:bg-neutral-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500"
                aria-label="Send prompt"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </form>
      </aside>
    </motion.div>
  );
};
