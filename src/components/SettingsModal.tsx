import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  RefreshCw,
  Server,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_EMBED_MODEL,
  supportsThinkingLevel,
} from '../services/db';
import { fetchOllamaModels, type OllamaModelInfo } from '../services/ollamaAligner';
import type {
  AlignmentProvider,
  AppSettings,
  ModelPreset,
  ThinkingLevelOption,
} from '../types/corpus';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  projectName: string;
  projectDomain: string;
  projectSourceTitle: string;
  targetWordsPerChunk: number;
  onSave: (
    nextSettings: AppSettings,
    projectMeta: {
      name: string;
      domain: string;
      sourceTitle: string;
      targetWordsPerChunk: number;
    }
  ) => void;
}

const PROVIDERS: Array<{
  id: AlignmentProvider;
  label: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'gemini',
    label: 'Gemini API (Cloud)',
    subtitle: 'Structured JSON via Google GenAI',
    icon: Sparkles,
  },
  {
    id: 'ollama-llm',
    label: 'Ollama (Local LLM)',
    subtitle: 'Offline /api/chat JSON schema',
    icon: Server,
  },
  {
    id: 'ollama-embed',
    label: 'Ollama (Local Embeddings — Fast)',
    subtitle: 'Offline /api/embed + DP alignment',
    icon: Cpu,
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  projectName,
  projectDomain,
  projectSourceTitle,
  targetWordsPerChunk,
  onSave,
}) => {
  const [provider, setProvider] = useState<AlignmentProvider>(settings.provider);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [modelPreset, setModelPreset] = useState<ModelPreset>(settings.modelPreset);
  const [customModelId, setCustomModelId] = useState(settings.customModelId);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(settings.thinkingLevel);
  const resolvedGeminiModelId =
    modelPreset === 'custom'
      ? customModelId.trim()
      : modelPreset;
  const geminiSupportsThinking = supportsThinkingLevel(resolvedGeminiModelId);

  const [ollamaBaseUrl, setOllamaBaseUrl] = useState(
    settings.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL
  );
  const [ollamaLlmModel, setOllamaLlmModel] = useState(settings.ollamaLlmModel);
  const [ollamaEmbedModel, setOllamaEmbedModel] = useState(
    settings.ollamaEmbedModel || DEFAULT_OLLAMA_EMBED_MODEL
  );

  const [fetchedModels, setFetchedModels] = useState<OllamaModelInfo[]>([]);
  const [isTestingOllama, setIsTestingOllama] = useState(false);
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [ollamaSuccess, setOllamaSuccess] = useState<string | null>(null);
  const [useManualModelInput, setUseManualModelInput] = useState(false);

  const [concurrency, setConcurrency] = useState(settings.concurrency);
  const [rateLimitPacingEnabled, setRateLimitPacingEnabled] = useState(
    settings.geminiRateLimitPacingEnabled
  );
  const [maxRequestsPerMinute, setMaxRequestsPerMinute] = useState(
    settings.geminiMaxRequestsPerMinute
  );
  const [maxTokensPerMinute, setMaxTokensPerMinute] = useState(
    settings.geminiMaxTokensPerMinute
  );
  const [minDelaySeconds, setMinDelaySeconds] = useState(settings.geminiMinDelaySeconds);
  const [autoCalculateDelay, setAutoCalculateDelay] = useState(
    settings.geminiAutoCalculateDelay
  );
  const [chunkTargetWords, setChunkTargetWords] = useState(targetWordsPerChunk);
  const [name, setName] = useState(projectName);
  const [domain, setDomain] = useState(projectDomain || settings.domain);
  const [sourceTitle, setSourceTitle] = useState(projectSourceTitle || settings.sourceTitle);

  useEffect(() => {
    if (!isOpen) return;
    setProvider(settings.provider);
    setApiKey(settings.apiKey);
    setModelPreset(settings.modelPreset);
    setCustomModelId(settings.customModelId);
    setThinkingLevel(settings.thinkingLevel);
    setOllamaBaseUrl(settings.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL);
    setOllamaLlmModel(settings.ollamaLlmModel);
    setOllamaEmbedModel(settings.ollamaEmbedModel || DEFAULT_OLLAMA_EMBED_MODEL);
    setConcurrency(
      settings.provider === 'gemini' && settings.geminiRateLimitPacingEnabled
        ? 1
        : settings.concurrency
    );
    setRateLimitPacingEnabled(settings.geminiRateLimitPacingEnabled);
    setMaxRequestsPerMinute(settings.geminiMaxRequestsPerMinute);
    setMaxTokensPerMinute(settings.geminiMaxTokensPerMinute);
    setMinDelaySeconds(settings.geminiMinDelaySeconds);
    setAutoCalculateDelay(settings.geminiAutoCalculateDelay);
    setChunkTargetWords(targetWordsPerChunk);
    setName(projectName);
    setDomain(projectDomain || settings.domain);
    setSourceTitle(projectSourceTitle || settings.sourceTitle);
    setOllamaError(null);
    setOllamaSuccess(null);
  }, [isOpen, settings, projectName, projectDomain, projectSourceTitle, targetWordsPerChunk]);

  if (!isOpen) return null;

  const isOllama = provider === 'ollama-llm' || provider === 'ollama-embed';
  const activeOllamaModel = provider === 'ollama-llm' ? ollamaLlmModel : ollamaEmbedModel;
  const setActiveOllamaModel = (val: string) => {
    if (provider === 'ollama-llm') {
      setOllamaLlmModel(val);
    } else {
      setOllamaEmbedModel(val);
    }
  };

  const handleSelectProvider = (nextProvider: AlignmentProvider) => {
    setProvider(nextProvider);
    setOllamaError(null);
    setOllamaSuccess(null);

    if (nextProvider === 'ollama-llm') {
      // Auto-adjust default chunking for 6GB VRAM GPUs
      setChunkTargetWords(400);
      setConcurrency(1);
    } else if (nextProvider === 'gemini' && rateLimitPacingEnabled) {
      setConcurrency(1);
    } else if (nextProvider === 'ollama-embed') {
      if (!ollamaEmbedModel.trim()) {
        setOllamaEmbedModel(DEFAULT_OLLAMA_EMBED_MODEL);
      }
    }
  };

  const handleTestOllamaConnection = async () => {
    setIsTestingOllama(true);
    setOllamaError(null);
    setOllamaSuccess(null);

    try {
      const models = await fetchOllamaModels(ollamaBaseUrl);
      setFetchedModels(models);
      if (models.length === 0) {
        setOllamaSuccess('Connected to Ollama, but no local models were returned.');
        setUseManualModelInput(true);
      } else {
        setOllamaSuccess(
          `Connected — ${models.length} local model${models.length === 1 ? '' : 's'} found.`
        );
        if (provider === 'ollama-llm' && !ollamaLlmModel.trim()) {
          const preferred =
            models.find((m) => !/embed|bge|minilm|nomic/i.test(m.name)) ?? models[0];
          setOllamaLlmModel(preferred.name);
        } else if (provider === 'ollama-embed' && !ollamaEmbedModel.trim()) {
          const preferred =
            models.find((m) => /embed|persian|bge|nomic/i.test(m.name)) ?? models[0];
          setOllamaEmbedModel(preferred.name);
        }
        const currentModel = provider === 'ollama-llm' ? ollamaLlmModel : ollamaEmbedModel;
        const inList = models.some((m) => m.name === currentModel);
        setUseManualModelInput(Boolean(currentModel && !inList));
      }
    } catch (err) {
      setFetchedModels([]);
      setOllamaError(
        err instanceof Error
          ? err.message
          : 'Could not connect to Ollama. Make sure Ollama is running locally.'
      );
    } finally {
      setIsTestingOllama(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clampedChunkWords = Math.max(100, Math.min(4000, Number(chunkTargetWords) || 400));
    const clampedMaxRequests = Math.max(1, Math.floor(Number(maxRequestsPerMinute) || 12));
    onSave(
      {
        ...settings,
        provider,
        apiKey: apiKey.trim(),
        modelPreset,
        customModelId: customModelId.trim(),
        thinkingLevel,
        ollamaBaseUrl: ollamaBaseUrl.trim() || DEFAULT_OLLAMA_BASE_URL,
        ollamaLlmModel: ollamaLlmModel.trim(),
        ollamaEmbedModel: ollamaEmbedModel.trim() || DEFAULT_OLLAMA_EMBED_MODEL,
        geminiRateLimitPacingEnabled: rateLimitPacingEnabled,
        geminiMaxRequestsPerMinute: clampedMaxRequests,
        geminiMaxTokensPerMinute: Math.max(1, Math.floor(Number(maxTokensPerMinute) || 200_000)),
        geminiMinDelaySeconds: Math.max(0, Number(minDelaySeconds) || 0),
        geminiAutoCalculateDelay: autoCalculateDelay,
        concurrency:
          provider === 'ollama-llm' || (provider === 'gemini' && rateLimitPacingEnabled)
            ? 1
            : Math.max(1, Math.min(3, concurrency)),
        domain: domain.trim() || 'General',
        sourceTitle: sourceTitle.trim() || 'Untitled Book',
      },
      {
        name: name.trim() || 'Untitled Corpus',
        domain: domain.trim() || 'General',
        sourceTitle: sourceTitle.trim() || 'Untitled Book',
        targetWordsPerChunk: clampedChunkWords,
      }
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Provider &amp; Corpus Settings
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Choose between Cloud Gemini API or 100% offline Local Ollama models.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          {/* Provider Toggle */}
          <div>
            <label className="mb-2 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Alignment Provider
            </label>
            <div className="grid gap-2 sm:grid-cols-3">
              {PROVIDERS.map((opt) => {
                const Icon = opt.icon;
                const active = provider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectProvider(opt.id)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                      active
                        ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:border-indigo-400 dark:bg-indigo-950/40'
                        : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Icon
                        className={`h-3.5 w-3.5 ${
                          active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                        }`}
                      />
                      <span
                        className={`text-xs font-semibold ${
                          active
                            ? 'text-indigo-900 dark:text-indigo-100'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </span>
                    </div>
                    <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {opt.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {!isOllama ? (
            <>
              {/* Gemini API Key */}
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-500" />
                  Gemini API Key
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="AIzaSy..."
                    autoComplete="off"
                    className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-10 pl-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    className="absolute inset-y-0 right-2.5 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Stored locally in <code>localStorage</code> and sent only to Google Gemini API directly from your browser.
                </p>
              </div>

              {/* Model Selector */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Gemini Model
                  </label>
                  <select
                    value={modelPreset}
                    onChange={(e) => setModelPreset(e.target.value as ModelPreset)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recommended)</option>
                    <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                    <option value="custom">Custom Model ID…</option>
                  </select>
                </div>

                {geminiSupportsThinking ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Thinking Level
                    </label>
                    <select
                      value={thinkingLevel}
                      onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevelOption)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      <option value="LOW">LOW (Default — fast &amp; economical)</option>
                      <option value="MEDIUM">MEDIUM (Complex literary texts)</option>
                    </select>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                    This Gemma model does not support thinking levels. No <code>thinkingConfig</code>{' '}
                    parameter will be sent.
                  </div>
                )}
              </div>

              {modelPreset === 'custom' && (
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Custom Model ID
                  </label>
                  <input
                    type="text"
                    value={customModelId}
                    onChange={(e) => setCustomModelId(e.target.value)}
                    placeholder="e.g. gemini-3.5-flash-lite or gemma-4-26b-a4b-it"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

              <div className="flex items-start gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/70 p-3 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <span>
                  {geminiSupportsThinking
                    ? <>Generation requests use <code>thinkingConfig.thinkingLevel</code> and strict{' '}</>
                    : <>Gemma generation requests omit <code>thinkingConfig</code> and use strict{' '}</>}
                  <code>responseSchema</code> JSON output without unsupported sampling/penalty parameters
                  (<code>temperature</code>, <code>topK</code>, <code>topP</code>,{' '}
                  <code>frequencyPenalty</code>, <code>presencePenalty</code>). 
                </span>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Rate Limit Pacing
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Pace Gemini requests against rolling one-minute RPM and TPM limits.
                    </p>
                  </div>
                  <label className="flex shrink-0 items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={rateLimitPacingEnabled}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setRateLimitPacingEnabled(enabled);
                        if (enabled) setConcurrency(1);
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                    />
                    Enabled
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Max Requests Per Minute (RPM)
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={maxRequestsPerMinute}
                      disabled={!rateLimitPacingEnabled}
                      onChange={(e) => setMaxRequestsPerMinute(Number(e.target.value) || 1)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Max Tokens Per Minute (TPM)
                    <input
                      type="number"
                      min={1}
                      step={1000}
                      value={maxTokensPerMinute}
                      disabled={!rateLimitPacingEnabled}
                      onChange={(e) => setMaxTokensPerMinute(Number(e.target.value) || 1)}
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <div className="sm:col-span-2">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={autoCalculateDelay}
                        disabled={!rateLimitPacingEnabled}
                        onChange={(e) => setAutoCalculateDelay(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-950"
                      />
                      Automatically calculate minimum delay as 60 / max RPM
                    </label>
                    <label className="mt-2 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Minimum Delay Between Requests (seconds)
                      <input
                        type="number"
                        min={0}
                        max={60}
                        step={0.1}
                        value={
                          autoCalculateDelay
                            ? (60 / Math.max(1, maxRequestsPerMinute)).toFixed(2)
                            : minDelaySeconds
                        }
                        disabled={!rateLimitPacingEnabled || autoCalculateDelay}
                        onChange={(e) => setMinDelaySeconds(Number(e.target.value) || 0)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </label>
                  </div>
                </div>

                <p className="rounded-lg bg-indigo-50 px-3 py-2 text-[11px] text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
                  When pacing is enabled, Gemini requests run sequentially (concurrency 1) to avoid burst spikes.
                </p>
              </div>
            </>
          ) : (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              {/* Ollama Base URL + Test Connection */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Ollama Base URL
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={ollamaBaseUrl}
                    onChange={(e) => setOllamaBaseUrl(e.target.value)}
                    placeholder="/ollama-api"
                    className="min-w-[200px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleTestOllamaConnection}
                    disabled={isTestingOllama}
                    className="flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-950"
                  >
                    {isTestingOllama ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Test Connection &amp; Fetch Models
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Defaults to <code>/ollama-api</code> (Vite proxy to <code>http://localhost:11434</code> to prevent CORS errors). You can also enter <code>http://localhost:11434</code> directly.
                </p>

                {ollamaError && (
                  <div className="mt-2 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    <span>{ollamaError}</span>
                  </div>
                )}

                {ollamaSuccess && (
                  <div className="mt-2 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{ollamaSuccess}</span>
                  </div>
                )}
              </div>

              {/* Ollama Model Dropdown + Manual Fallback */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {provider === 'ollama-llm' ? 'Local LLM Model' : 'Local Embedding Model'}
                  </label>
                  {fetchedModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setUseManualModelInput((v) => !v)}
                      className="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      {useManualModelInput ? 'Choose from fetched list' : 'Enter model manually'}
                    </button>
                  )}
                </div>

                {fetchedModels.length > 0 && !useManualModelInput ? (
                  <select
                    value={
                      fetchedModels.some((m) => m.name === activeOllamaModel)
                        ? activeOllamaModel
                        : '__manual__'
                    }
                    onChange={(e) => {
                      if (e.target.value === '__manual__') {
                        setUseManualModelInput(true);
                      } else {
                        setActiveOllamaModel(e.target.value);
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {!fetchedModels.some((m) => m.name === activeOllamaModel) && (
                      <option value="__manual__">
                        {activeOllamaModel ? `Custom: ${activeOllamaModel}` : 'Select a local model…'}
                      </option>
                    )}
                    {fetchedModels.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={activeOllamaModel}
                    onChange={(e) => setActiveOllamaModel(e.target.value)}
                    placeholder={
                      provider === 'ollama-llm'
                        ? 'e.g. qwen2.5:7b-instruct or gemma3:4b'
                        : DEFAULT_OLLAMA_EMBED_MODEL
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                )}
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {provider === 'ollama-embed' ? (
                    <>
                      Default suggestion: <code>{DEFAULT_OLLAMA_EMBED_MODEL}</code>. Aligns entire books via <code>/api/embed</code> with zero text hallucination.
                    </>
                  ) : (
                    <>
                      Uses <code>/api/chat</code> with Ollama Structured Outputs (<code>format</code> JSON schema) and <code>temperature: 0</code>.
                    </>
                  )}
                </p>
              </div>

              {provider === 'ollama-llm' && (
                <div className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 dark:border-slate-800">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Target Words / Chunk (6GB VRAM default: 400)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={3500}
                      step={50}
                      value={chunkTargetWords}
                      onChange={(e) => setChunkTargetWords(Number(e.target.value) || 400)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-end">
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 p-2.5 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>
                        Chunk size auto-defaults to <strong>400 words</strong> and concurrency to{' '}
                        <strong>1</strong> to prevent 6GB VRAM OOM errors.
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Corpus Metadata (TMX Export) */}
          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <h3 className="mb-3 text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
              Project &amp; TMX 1.4b Metadata
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Project Name (used for AntPConc filenames)
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. The_Little_Prince_EN_FA"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Domain (<code>x-Domain</code>)
                </label>
                <input
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="Literature, Legal, Scientific…"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Source Title (<code>x-Source</code>)
                </label>
                <input
                  type="text"
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  placeholder="Book title & translator"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {provider !== 'ollama-embed' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Default Chunk Concurrency (1–3)
                  </label>
                  <select
                    value={
                      provider === 'gemini' && rateLimitPacingEnabled ? 1 : concurrency
                    }
                    disabled={
                      provider === 'ollama-llm' ||
                      (provider === 'gemini' && rateLimitPacingEnabled)
                    }
                    onChange={(e) => setConcurrency(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value={1}>1 (Sequential)</option>
                    <option value={2}>2 (Balanced)</option>
                    <option value={3}>3 (Fastest)</option>
                  </select>
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

