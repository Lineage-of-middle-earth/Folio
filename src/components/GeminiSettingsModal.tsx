import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  clearGeminiApiKey,
  formatGeminiError,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  hasStoredLocalGeminiKey,
  maskApiKey,
  runGeminiInteraction,
  saveGeminiApiKey,
  saveGeminiModel,
} from '../lib/geminiClient';

interface GeminiSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

export const GeminiSettingsModal: React.FC<GeminiSettingsModalProps> = ({
  isOpen,
  onClose,
  onNotify,
}) => {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [modelId, setModelId] = useState(DEFAULT_GEMINI_MODEL);
  const [showKey, setShowKey] = useState(false);
  const [hasLocalKey, setHasLocalKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setApiKeyInput(getStoredGeminiApiKey());
    setModelId(getStoredGeminiModel());
    setHasLocalKey(hasStoredLocalGeminiKey());
    setShowKey(false);
    setTestResult(null);
  }, [isOpen]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveGeminiApiKey(apiKeyInput);
    saveGeminiModel(modelId);
    setHasLocalKey(Boolean(apiKeyInput.trim()));
    onNotify?.(
      apiKeyInput.trim()
        ? 'Gemini API key & model saved in browser storage'
        : 'Gemini settings updated'
    );
    onClose();
  };

  const handleClearKey = () => {
    clearGeminiApiKey();
    setApiKeyInput('');
    setHasLocalKey(false);
    setTestResult(null);
    onNotify?.('Cleared Gemini API key from browser storage');
  };

  const handleTestConnection = async () => {
    const candidateKey = apiKeyInput.trim();
    if (!candidateKey) {
      setTestResult({
        ok: false,
        message: 'Enter a Gemini API key first.',
      });
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const res = await runGeminiInteraction({
        prompt: 'Reply with exactly: OK',
        model: modelId,
        apiKeyOverride: candidateKey,
      });
      saveGeminiApiKey(candidateKey);
      saveGeminiModel(modelId);
      setHasLocalKey(true);
      setTestResult({
        ok: true,
        message: `Connected (${modelId}): "${res.text || 'OK'}"`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        message: formatGeminiError(err),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="gemini-settings-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSave}
            className="w-full max-w-lg space-y-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-[#20201E]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-base font-semibold text-neutral-900 dark:text-neutral-100">
                    Gemini AI Settings
                  </h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    Stored only in this browser&apos;s localStorage
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                aria-label="Close Gemini settings"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="folio-gemini-key"
                  className="text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Gemini API Key
                </label>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  <span>Get key in Google AI Studio</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div className="relative flex items-center">
                <KeyRound className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-neutral-400" />
                <input
                  id="folio-gemini-key"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-neutral-200 bg-[#F8F8F7] py-2 pl-9 pr-10 font-mono text-xs text-neutral-900 outline-none focus:border-blue-500 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-100"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  className="absolute right-2.5 rounded p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                  title={showKey ? 'Hide API key' : 'Show API key'}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                >
                  {showKey ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              {hasLocalKey && apiKeyInput.trim() && (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Saved key: <span className="font-mono">{maskApiKey(apiKeyInput)}</span>
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="folio-gemini-model"
                className="block text-xs font-medium text-neutral-700 dark:text-neutral-300"
              >
                Model
              </label>
              <select
                id="folio-gemini-model"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                className="w-full rounded-lg border border-neutral-200 bg-[#F8F8F7] px-3 py-2 text-xs text-neutral-900 outline-none focus:border-blue-500 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-100"
              >
                {GEMINI_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} — {opt.description}
                  </option>
                ))}
              </select>
            </div>

            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  testResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300'
                }`}
              >
                {testResult.ok && (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span className="break-words">{testResult.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-3 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing || !apiKeyInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  )}
                  <span>{testing ? 'Testing...' : 'Test & Save'}</span>
                </button>
                {hasLocalKey && (
                  <button
                    type="button"
                    onClick={handleClearKey}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear Key</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-[#191918] dark:text-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <span>Save</span>
                </button>
              </div>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
