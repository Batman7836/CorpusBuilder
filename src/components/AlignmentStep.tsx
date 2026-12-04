import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Server,
  Sparkles,
} from 'lucide-react';
import type {
  AlignmentProvider,
  ChunkPair,
  EmbeddingBatchJob,
  ThinkingLevelOption,
} from '../types/corpus';

interface AlignmentStepProps {
  provider: AlignmentProvider;
  chunks: ChunkPair[];
  embeddingBatches: EmbeddingBatchJob[];
  enSentenceCount: number;
  faSentenceCount: number;
  hasDocs: boolean;
  segmentCount: number;
  isRunning: boolean;
  isPaused: boolean;
  statusNote: string | null;
  concurrency: number;
  lockConcurrency?: boolean;
  modelId: string;
  thinkingLevel: ThinkingLevelOption;
  isConfigured: boolean;
  onChangeConcurrency: (n: number) => void;
  onStartOrResume: () => void;
  onPause: () => void;
  onRetryFailed: () => void;
  onRetrySingleItem: (index: number) => void;
  onResetAll: () => void;
  onOpenSettings: () => void;
  onProceedToProofread: () => void;
}

export const AlignmentStep: React.FC<AlignmentStepProps> = ({
  provider,
  chunks,
  embeddingBatches,
  enSentenceCount,
  faSentenceCount,
  hasDocs,
  segmentCount,
  isRunning,
  isPaused,
  statusNote,
  concurrency,
  lockConcurrency = false,
  modelId,
  thinkingLevel,
  isConfigured,
  onChangeConcurrency,
  onStartOrResume,
  onPause,
  onRetryFailed,
  onRetrySingleItem,
  onResetAll,
  onOpenSettings,
  onProceedToProofread,
}) => {
  const [expandedChunk, setExpandedChunk] = useState<number | null>(null);

  const isEmbedMode = provider === 'ollama-embed';
  const isOllamaLlm = provider === 'ollama-llm';

  const items = isEmbedMode ? embeddingBatches : chunks;
  const completedCount = items.filter((c) => c.status === 'completed').length;
  const failedCount = items.filter((c) => c.status === 'failed').length;
  const processingItems = items.filter((c) => c.status === 'processing');
  const processingCount = processingItems.length;
  const pendingCount = items.filter((c) => c.status === 'pending').length;
  const totalCount = items.length;

  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const actualInputTokens = chunks.reduce((s, c) => s + (c.actualInputTokens ?? 0), 0);
  const actualOutputTokens = chunks.reduce((s, c) => s + (c.actualOutputTokens ?? 0), 0);

  const activeItemNumber =
    processingItems.length > 0
      ? processingItems[0].index + 1
      : Math.min(totalCount, completedCount + 1);

  const liveProgressLabel = isRunning
    ? isEmbedMode
      ? `Embedding batch ${activeItemNumber}/${totalCount}...`
      : `Aligning chunk ${activeItemNumber}/${totalCount}...`
    : null;

  if (isEmbedMode ? !hasDocs || totalCount === 0 : totalCount === 0) {
    return (
      <div className="mx-auto max-w-3xl p-8 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-10 dark:border-slate-800 dark:bg-slate-900">
          <Sparkles className="mx-auto mb-3 h-8 w-8 text-slate-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No {isEmbedMode ? 'Documents' : 'Chunks'} Ready Yet
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Upload both English and Persian books in Step 1 first to{' '}
            {isEmbedMode ? 'prepare sentence batches' : 'generate proportional chunks'}.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6">
      {/* Control Panel */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              {isEmbedMode ? (
                <Cpu className="h-4 w-4 text-indigo-500" />
              ) : isOllamaLlm ? (
                <Server className="h-4 w-4 text-indigo-500" />
              ) : (
                <Sparkles className="h-4 w-4 text-indigo-500" />
              )}
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {isEmbedMode
                  ? '2. Ollama Fast Embedding Alignment'
                  : isOllamaLlm
                  ? '2. Ollama Local LLM Alignment'
                  : '2. Gemini Sentence Alignment Engine'}
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Model:{' '}
              <code className="font-semibold text-indigo-600 dark:text-indigo-400">
                {modelId || 'Not selected'}
              </code>
              {provider === 'gemini' && (
                <>
                  {' '}
                  · Thinking Level: <code className="font-semibold">{thinkingLevel}</code> · Overlap segments are automatically deduplicated on stitch.
                </>
              )}
              {isOllamaLlm && (
                <>
                  {' '}
                  · Local <code>/api/chat</code> with JSON schema structured outputs (<code>temperature: 0</code>).
                </>
              )}
              {isEmbedMode && (
                <>
                  {' '}
                  · {enSentenceCount.toLocaleString()} EN / {faSentenceCount.toLocaleString()} FA sentences · Monotonic DP alignment (1-to-1, 1-to-2, 2-to-1, skip).
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!isEmbedMode && (
              <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <span className="text-slate-500 dark:text-slate-400">Concurrency:</span>
                <select
                  value={concurrency}
                  disabled={isRunning || lockConcurrency}
                  onChange={(e) => onChangeConcurrency(Number(e.target.value))}
                  className="bg-transparent font-semibold text-slate-800 outline-none dark:text-slate-100"
                >
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                </select>
                {lockConcurrency && (
                  <span className="text-[10px] font-medium text-indigo-600 dark:text-indigo-400">
                    paced
                  </span>
                )}
              </label>
            )}

            {!isConfigured ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-600"
              >
                <KeyRound className="h-4 w-4" />
                {provider === 'gemini' ? 'Enter Gemini API Key' : 'Select Ollama Model'}
              </button>
            ) : isRunning ? (
              <button
                type="button"
                onClick={onPause}
                className="flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-amber-700"
              >
                <Pause className="h-4 w-4" />
                Pause Alignment
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartOrResume}
                disabled={pendingCount === 0 && failedCount === 0}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                {isPaused || completedCount > 0
                  ? 'Resume Alignment'
                  : isEmbedMode
                  ? 'Start Fast Embedding Alignment'
                  : 'Start AI Alignment'}
              </button>
            )}

            {failedCount > 0 && !isRunning && (
              <button
                type="button"
                onClick={onRetryFailed}
                className="flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry {failedCount} Failed
              </button>
            )}

            {(completedCount > 0 || failedCount > 0) && !isRunning && (
              <button
                type="button"
                onClick={onResetAll}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Reset All
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              {liveProgressLabel && (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {liveProgressLabel}
                </span>
              )}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {completedCount} of {totalCount} {isEmbedMode ? 'batches' : 'chunks'} completed (
                {progressPct}%)
                {processingCount > 0 && ` · ${processingCount} running`}
                {failedCount > 0 && ` · ${failedCount} failed`}
              </span>
            </div>
            <div className="flex items-center gap-4 text-slate-500 dark:text-slate-400">
              <span>
                {isEmbedMode ? 'Aligned segments' : 'Stitched segments'}:{' '}
                <strong className="text-slate-800 dark:text-slate-100">{segmentCount}</strong>
              </span>
              {!isEmbedMode && (actualInputTokens > 0 || actualOutputTokens > 0) && (
                <span>
                  Actual tokens: {actualInputTokens.toLocaleString()} in /{' '}
                  {actualOutputTokens.toLocaleString()} out
                </span>
              )}
            </div>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {statusNote && (
            <div
              role="status"
              aria-live="polite"
              className={`mt-2 inline-flex rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                statusNote.startsWith('429 Cooldown')
                  ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                  : statusNote.startsWith('Pacing:')
                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {statusNote}
            </div>
          )}
        </div>

        {segmentCount > 0 && (
          <div className="mt-5 flex items-center justify-end border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onProceedToProofread}
              className="flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700"
            >
              <span>Open Proofreading Workspace ({segmentCount} rows)</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Embedding Batch Cards (Mode B) or Chunk Cards (Mode A / Gemini) */}
      {isEmbedMode ? (
        <div className="space-y-2.5">
          {embeddingBatches.map((batch) => (
            <div
              key={batch.index}
              className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3">
                  {batch.status === 'completed' && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  )}
                  {batch.status === 'processing' && (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-500" />
                  )}
                  {batch.status === 'failed' && (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                  )}
                  {batch.status === 'pending' && (
                    <div className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-slate-300 dark:border-slate-600" />
                  )}

                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Batch #{batch.index + 1} ({batch.side === 'en' ? 'English' : 'Persian'} #
                        {batch.sideBatchIndex + 1})
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          batch.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : batch.status === 'processing'
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                            : batch.status === 'failed'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {batch.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Sentences {batch.sentenceStart + 1}–{batch.sentenceEnd} ({batch.sentenceCount}{' '}
                      sentences)
                      {batch.attempts > 0 ? ` · Attempts: ${batch.attempts}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {batch.status === 'failed' && !isRunning && (
                    <button
                      type="button"
                      onClick={() => onRetrySingleItem(batch.index)}
                      className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Retry Batch
                    </button>
                  )}
                </div>
              </div>

              {batch.error && (
                <div className="mx-4 mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                  {batch.error}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          {chunks.map((chunk) => {
            const isExpanded = expandedChunk === chunk.index;
            return (
              <div
                key={chunk.index}
                className="rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-3">
                    {chunk.status === 'completed' && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                    )}
                    {chunk.status === 'processing' && (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-500" />
                    )}
                    {chunk.status === 'failed' && (
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                    )}
                    {chunk.status === 'pending' && (
                      <div className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-slate-300 dark:border-slate-600" />
                    )}

                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Chunk #{chunk.index + 1}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            chunk.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : chunk.status === 'processing'
                              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                              : chunk.status === 'failed'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {chunk.status}
                        </span>
                        {chunk.segments && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {chunk.segments.length} aligned pairs
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        EN: {chunk.enWordCount}w · FA window: {chunk.faWordCount}w
                        {chunk.attempts > 0 ? ` · Attempts: ${chunk.attempts}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {(chunk.status === 'failed' || (chunk.status === 'completed' && !isRunning)) && (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => onRetrySingleItem(chunk.index)}
                        className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {chunk.status === 'failed' ? 'Retry Chunk' : 'Re-run'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedChunk(isExpanded ? null : chunk.index)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      aria-label="Toggle chunk details"
                    >
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {chunk.error && (
                  <div className="mx-4 mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                    {chunk.error}
                  </div>
                )}

                {isExpanded && (
                  <div className="grid gap-3 border-t border-slate-200 p-4 text-xs lg:grid-cols-2 dark:border-slate-800">
                    <div>
                      <p className="mb-1 font-semibold text-slate-600 dark:text-slate-400">
                        English Excerpt
                      </p>
                      <div className="max-h-40 overflow-y-auto rounded-xl bg-slate-50 p-3 leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                        {chunk.enText}
                      </div>
                    </div>
                    <div>
                      <p className="mb-1 font-semibold text-slate-600 dark:text-slate-400">
                        Persian Window
                      </p>
                      <div
                        dir="rtl"
                        className="font-persian max-h-40 overflow-y-auto rounded-xl bg-slate-50 p-3 leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300"
                      >
                        {chunk.faText}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

