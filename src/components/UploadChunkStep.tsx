import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  FileText,
  Layers,
  Loader2,
  Sparkles,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import type { AlignmentProvider, ChunkPair, CostEstimate, SourceDocument } from '../types/corpus';
import { parseUploadedFile, type ParseProgress } from '../utils/parsers';

interface UploadChunkStepProps {
  enDoc: SourceDocument | null;
  faDoc: SourceDocument | null;
  chunks: ChunkPair[];
  costEstimate: CostEstimate | null;
  provider: AlignmentProvider;
  targetWordsPerChunk: number;
  overlapRatio: number;
  sectionTitle?: string;
  onSectionTitleChange?: (title: string) => void;
  onUploadDoc: (lang: 'en' | 'fa', doc: SourceDocument) => void;
  onLoadSample: () => void;
  onUpdateChunkConfig: (targetWords: number, overlapRatio: number) => void;
  onProceedToAlign: () => void;
}

export const UploadChunkStep: React.FC<UploadChunkStepProps> = ({
  enDoc,
  faDoc,
  chunks,
  costEstimate,
  provider,
  targetWordsPerChunk,
  overlapRatio,
  sectionTitle,
  onSectionTitleChange,
  onUploadDoc,
  onLoadSample,
  onUpdateChunkConfig,
  onProceedToAlign,
}) => {
  const [enProgress, setEnProgress] = useState<ParseProgress | null>(null);
  const [faProgress, setFaProgress] = useState<ParseProgress | null>(null);
  const [enError, setEnError] = useState<string | null>(null);
  const [faError, setFaError] = useState<string | null>(null);
  const [dragSide, setDragSide] = useState<'en' | 'fa' | null>(null);
  const [showAllChunks, setShowAllChunks] = useState(false);

  const enInputRef = useRef<HTMLInputElement>(null);
  const faInputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File, lang: 'en' | 'fa') => {
    const setProgress = lang === 'en' ? setEnProgress : setFaProgress;
    const setError = lang === 'en' ? setEnError : setFaError;
    setError(null);

    try {
      const doc = await parseUploadedFile(file, lang, setProgress);
      onUploadDoc(lang, doc);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse file.');
    } finally {
      setProgress(null);
    }
  };

  const renderDropzone = (lang: 'en' | 'fa') => {
    const isEn = lang === 'en';
    const doc = isEn ? enDoc : faDoc;
    const progress = isEn ? enProgress : faProgress;
    const error = isEn ? enError : faError;
    const inputRef = isEn ? enInputRef : faInputRef;

    return (
      <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                isEn
                  ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
              }`}
            >
              {isEn ? 'ENGLISH (LTR)' : 'PERSIAN (RTL)'}
            </span>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Source Book' : 'Target Translation'}
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">.pdf, .epub, .txt</span>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.epub,.txt,application/pdf,application/epub+zip,text/plain"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file, lang);
            e.target.value = '';
          }}
        />

        <div
          role="button"
          tabIndex={0}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragSide(lang);
          }}
          onDragLeave={() => setDragSide(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragSide(null);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFile(file, lang);
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition ${
            dragSide === lang
              ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30'
              : 'border-slate-300 bg-slate-50/60 hover:border-indigo-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-indigo-500'
          }`}
        >
          {progress ? (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                {progress.stage === 'reading' && 'Reading file…'}
                {progress.stage === 'extracting' &&
                  `Extracting ${progress.current} / ${progress.total}…`}
                {progress.stage === 'normalizing' && 'Normalizing text…'}
              </p>
            </div>
          ) : (
            <>
              <UploadCloud className="mb-2 h-8 w-8 text-slate-400 dark:text-slate-500" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {doc ? 'Drop another file to replace' : `Drop ${isEn ? 'English' : 'Persian'} book here`}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                or click to browse local files (processed 100% client-side)
              </p>
            </>
          )}
        </div>

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {doc && (
          <div className="mt-4 space-y-3">
            {/* File metadata summary */}
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs dark:bg-slate-800/60">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-indigo-500" />
                <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                  {doc.fileName}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-slate-500 dark:text-slate-400">
                {doc.pageCount !== undefined && <span>{doc.pageCount} pages/ch.</span>}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {doc.wordCount.toLocaleString()} words
                </span>
              </div>
            </div>

            {/* Warnings (e.g. reversed or garbled PDF text) */}
            {doc.warnings.map((w) => (
              <div
                key={w.id}
                className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${
                  w.severity === 'error'
                    ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
                    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200'
                }`}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">{w.title}</p>
                  <p className="mt-0.5 opacity-90">{w.detail}</p>
                </div>
              </div>
            ))}

            {/* Normalization stats */}
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {!isEn && (
                <>
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    ي→ی: {doc.stats.arabicYaReplaced}
                  </span>
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    ك→ک: {doc.stats.arabicKafReplaced}
                  </span>
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    ZWNJ preserved: {doc.stats.zwnjPreserved}
                  </span>
                </>
              )}
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Page # stripped: {doc.stats.pageNumbersRemoved}
              </span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Headers stripped: {doc.stats.runningHeadersRemoved}
              </span>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Hyphens fixed: {doc.stats.hyphenationsFixed}
              </span>
            </div>

            {/* Extracted snippet preview */}
            <div>
              <p className="mb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Normalized Text Preview
              </p>
              <div
                dir={isEn ? 'ltr' : 'rtl'}
                className={`max-h-32 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 ${
                  isEn ? 'font-sans' : 'font-persian'
                }`}
              >
                {doc.normalizedText.slice(0, 650)}
                {doc.normalizedText.length > 650 ? '…' : ''}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const visibleChunks = showAllChunks ? chunks : chunks.slice(0, 6);

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6">
      {onSectionTitleChange && (
        <label className="block space-y-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
          Section Name
          <input
            value={sectionTitle ?? ''}
            onChange={(event) => onSectionTitleChange(event.target.value)}
            placeholder="Preface, Chapter 1…"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
      )}
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            1. Upload Books, Normalize &amp; Preview Chunks
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Upload your English and Persian editions. Persian script is automatically normalized (ي→ی, ك→ک, ZWNJ preserved) and split proportionally with a 15% overlap window.
          </p>
        </div>

        <button
          type="button"
          onClick={onLoadSample}
          className="flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-950"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Load Sample Literary Excerpt
        </button>
      </div>

      {/* Dual Dropzones */}
      <div className="grid gap-5 lg:grid-cols-2">
        {renderDropzone('en')}
        {renderDropzone('fa')}
      </div>

      {/* Chunking Controls & Cost Preview */}
      {enDoc && faDoc && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-indigo-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Smart Proportional Chunking &amp; Cost Estimate
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span>Target EN words / chunk:</span>
                <input
                  type="number"
                  min={100}
                  max={3500}
                  step={50}
                  value={targetWordsPerChunk}
                  onChange={(e) =>
                    onUpdateChunkConfig(Number(e.target.value) || 400, overlapRatio)
                  }
                  className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span>FA overlap window:</span>
                <select
                  value={Math.round(overlapRatio * 100)}
                  onChange={(e) =>
                    onUpdateChunkConfig(targetWordsPerChunk, Number(e.target.value) / 100)
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value={10}>10%</option>
                  <option value={15}>15% (Recommended)</option>
                  <option value={20}>20%</option>
                  <option value={25}>25%</option>
                </select>
              </label>
            </div>
          </div>

          {costEstimate && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/50">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  API Chunks
                </p>
                <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                  {costEstimate.chunkCount}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {costEstimate.totalEnWords.toLocaleString()} EN /{' '}
                  {costEstimate.totalFaWords.toLocaleString()} FA words
                </p>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/50">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Est. Input Tokens
                </p>
                <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                  {costEstimate.estimatedInputTokens.toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  ~${costEstimate.estimatedInputCostUsd.toFixed(4)} @ $0.30/1M
                </p>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5 dark:bg-slate-800/50">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Est. Output Tokens
                </p>
                <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                  {costEstimate.estimatedOutputTokens.toLocaleString()}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  ~${costEstimate.estimatedOutputCostUsd.toFixed(4)} @ $2.50/1M
                </p>
              </div>

              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 dark:border-indigo-900/60 dark:bg-indigo-950/30">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                  <Coins className="h-3.5 w-3.5" />
                  <span>
                    {provider === 'gemini'
                      ? `Est. Total Cost (${costEstimate.modelId})`
                      : `Local Offline (${provider === 'ollama-llm' ? 'Ollama LLM' : 'Ollama Embed'})`}
                  </span>
                </div>
                <p className="mt-1 text-xl font-bold text-indigo-900 dark:text-indigo-100">
                  {provider === 'gemini'
                    ? `$${costEstimate.estimatedTotalCostUsd.toFixed(4)}`
                    : '$0.00 (Free)'}
                </p>
                <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
                  {provider === 'gemini'
                    ? costEstimate.isExactModelPricing
                      ? 'Based on gemini-3.5-flash-lite rates'
                      : 'Estimated using flash-lite reference rate'
                    : provider === 'ollama-embed'
                    ? 'Step 2 embeds full sentences in 64-sentence batches'
                    : 'Running locally via Ollama (no cloud API cost)'}
                </p>
              </div>
            </div>
          )}

          {/* Chunk Preview List */}
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Chunk Boundary Preview ({chunks.length} chunks)
              </span>
              {chunks.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllChunks((s) => !s)}
                  className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  {showAllChunks ? 'Show fewer' : `Show all ${chunks.length} chunks`}
                </button>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {visibleChunks.map((c) => (
                <div
                  key={c.index}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
                    <span>Chunk #{c.index + 1}</span>
                    <span className="text-[11px] font-normal text-slate-500">
                      ~{(c.estimatedInputTokens + c.estimatedOutputTokens).toLocaleString()} tok
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    EN: {c.enWordCount}w ({Math.round(c.enStartRatio * 100)}%–
                    {Math.round(c.enEndRatio * 100)}%) · FA window: {c.faWordCount}w (
                    {Math.round(c.faStartRatio * 100)}%–{Math.round(c.faEndRatio * 100)}%)
                  </p>
                  <p className="mt-1.5 line-clamp-1 text-[11px] text-slate-600 dark:text-slate-300">
                    {c.enText}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <span>Ready to align {chunks.length} chunk{chunks.length === 1 ? '' : 's'}</span>
            </div>
            <button
              type="button"
              onClick={onProceedToAlign}
              className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
            >
              <span>Proceed to AI Alignment</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
