import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlignmentStep } from './components/AlignmentStep';
import { ExportStep } from './components/ExportStep';
import { ProjectsModal } from './components/ProjectsModal';
import { ProofreadStep } from './components/ProofreadStep';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';
import { UploadChunkStep } from './components/UploadChunkStep';
import {
  createNewProject,
  deleteProject as deleteProjectFromDb,
  getActiveProjectId,
  getResolvedModelId,
  isProviderConfigured,
  listProjects,
  loadSettings,
  saveProject as saveProjectToDb,
  saveSettings,
  setActiveProjectId as setActiveProjectIdInStorage,
} from './services/db';
import { alignChunkWithGemini, stitchAlignedChunks } from './services/geminiAligner';
import {
  alignChunkWithOllama,
  alignSentencesWithDP,
  embedSentencesBatch,
  OLLAMA_CONNECTION_ERROR,
  prepareEmbeddingAlignment,
} from './services/ollamaAligner';
import type {
  AlignedSegment,
  AppSettings,
  ChunkPair,
  CorpusProject,
  EmbeddingBatchJob,
  SourceDocument,
} from './types/corpus';
import { buildProportionalChunks, calculateCostEstimate } from './utils/chunker';
import { normalizeEnglishText, normalizePersianText } from './utils/persian';
import { GeminiRateLimiter } from './utils/rateLimiter';
import { SAMPLE_EN_TEXT, SAMPLE_FA_TEXT } from './utils/sampleCorpus';

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [projects, setProjects] = useState<CorpusProject[]>([]);
  const [currentProject, setCurrentProject] = useState<CorpusProject | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isProjectsOpen, setIsProjectsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Alignment runner state
  const [isRunningAlignment, setIsRunningAlignment] = useState(false);
  const [isPausedAlignment, setIsPausedAlignment] = useState(false);
  const [alignmentStatusNote, setAlignmentStatusNote] = useState<string | null>(null);
  const [embeddingBatches, setEmbeddingBatches] = useState<EmbeddingBatchJob[]>([]);
  const [embeddingSentences, setEmbeddingSentences] = useState<{
    enSentences: string[];
    faSentences: string[];
  }>({ enSentences: [], faSentences: [] });

  const abortControllerRef = useRef<AbortController | null>(null);
  const embeddingVectorsRef = useRef<{ en: number[][]; fa: number[][] }>({
    en: [],
    fa: [],
  });
  const geminiRateLimiterRef = useRef<{
    key: string;
    limiter: GeminiRateLimiter;
  } | null>(null);

  // Synchronize dark/light theme class on document element
  useEffect(() => {
    if (settings.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [settings.theme]);

  useEffect(() => {
    if (
      settings.provider !== 'ollama-embed' ||
      !currentProject?.enDoc ||
      !currentProject.faDoc
    ) {
      return;
    }
    const prepared = prepareEmbeddingAlignment(
      currentProject.enDoc.normalizedText,
      currentProject.faDoc.normalizedText
    );
    setEmbeddingSentences({
      enSentences: prepared.enSentences,
      faSentences: prepared.faSentences,
    });
    setEmbeddingBatches(prepared.batches);
    embeddingVectorsRef.current = {
      en: new Array(prepared.enSentences.length),
      fa: new Array(prepared.faSentences.length),
    };
  }, [
    settings.provider,
    currentProject?.id,
    currentProject?.enDoc?.normalizedText,
    currentProject?.faDoc?.normalizedText,
  ]);

  // Load projects from IndexedDB on startup
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        let loaded = await listProjects();
        if (loaded.length === 0) {
          const initProj = createNewProject('Demo EN-FA Corpus', settings.domain, settings.sourceTitle);
          await saveProjectToDb(initProj);
          loaded = [initProj];
        }
        if (!isMounted) return;

        setProjects(loaded);
        const storedActiveId = getActiveProjectId();
        const active = loaded.find((p) => p.id === storedActiveId) ?? loaded[0];
        setCurrentProject(active);
        setActiveProjectIdInStorage(active.id);
      } catch (err) {
        console.error('Failed to load project database:', err);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, [settings.domain, settings.sourceTitle]);

  // Auto-save project changes to IndexedDB
  const updateCurrentProject = useCallback(
    (updater: (prev: CorpusProject) => CorpusProject) => {
      setCurrentProject((prev) => {
        if (!prev) return null;
        const next = updater(prev);
        setIsSaving(true);
        saveProjectToDb(next)
          .catch((err) => console.error('Failed to auto-save project:', err))
          .finally(() => setIsSaving(false));
        return next;
      });
    },
    []
  );

  // Recalculate chunks when docs or chunk parameters change
  const rechunkDocs = useCallback(
    (
      enDoc: SourceDocument | null,
      faDoc: SourceDocument | null,
      targetWords: number,
      overlap: number
    ): ChunkPair[] => {
      if (!enDoc || !faDoc) return [];
      return buildProportionalChunks(
        enDoc.normalizedText,
        faDoc.normalizedText,
        targetWords,
        overlap
      );
    },
    []
  );

  const handleUploadDoc = (lang: 'en' | 'fa', doc: SourceDocument) => {
    updateCurrentProject((prev) => {
      const nextEn = lang === 'en' ? doc : prev.enDoc;
      const nextFa = lang === 'fa' ? doc : prev.faDoc;
      const chunks = rechunkDocs(
        nextEn,
        nextFa,
        prev.targetWordsPerChunk,
        prev.overlapRatio
      );
      return {
        ...prev,
        enDoc: nextEn,
        faDoc: nextFa,
        chunks,
        segments: [],
      };
    });
  };

  const handleLoadSample = () => {
    const enNorm = normalizeEnglishText(SAMPLE_EN_TEXT);
    const faNorm = normalizePersianText(SAMPLE_FA_TEXT);

    const enDoc: SourceDocument = {
      fileName: 'Clockmakers_Garden_EN.txt',
      fileType: 'txt',
      fileSize: SAMPLE_EN_TEXT.length,
      rawText: SAMPLE_EN_TEXT,
      normalizedText: enNorm.normalizedText,
      wordCount: enNorm.normalizedText.split(/\s+/).length,
      charCount: enNorm.normalizedText.length,
      warnings: enNorm.warnings,
      stats: enNorm.stats,
    };

    const faDoc: SourceDocument = {
      fileName: 'Clockmakers_Garden_FA.txt',
      fileType: 'txt',
      fileSize: SAMPLE_FA_TEXT.length,
      rawText: SAMPLE_FA_TEXT,
      normalizedText: faNorm.normalizedText,
      wordCount: faNorm.normalizedText.split(/\s+/).length,
      charCount: faNorm.normalizedText.length,
      warnings: faNorm.warnings,
      stats: faNorm.stats,
    };

    updateCurrentProject((prev) => {
      const chunks = rechunkDocs(enDoc, faDoc, 250, 0.15);
      return {
        ...prev,
        name: 'The Clockmaker\'s Garden (Sample)',
        domain: 'Literature',
        sourceTitle: 'The Clockmaker\'s Garden',
        enDoc,
        faDoc,
        chunks,
        segments: [],
      };
    });
  };

  const handleUpdateChunkConfig = (targetWords: number, overlapRatio: number) => {
    updateCurrentProject((prev) => {
      const chunks = rechunkDocs(prev.enDoc, prev.faDoc, targetWords, overlapRatio);
      return {
        ...prev,
        targetWordsPerChunk: targetWords,
        overlapRatio,
        chunks,
        segments: [],
      };
    });
  };

  const costEstimate = useMemo(() => {
    if (!currentProject || currentProject.chunks.length === 0) return null;
    return calculateCostEstimate(currentProject.chunks, getResolvedModelId(settings));
  }, [currentProject, settings]);

  // Alignment Queue Loop (Gemini API + Ollama Local LLM)
  const runAlignmentQueue = useCallback(
    async (chunksToProcessIndices: number[]) => {
      if (!currentProject || !isProviderConfigured(settings)) {
        setIsSettingsOpen(true);
        return;
      }

      setIsRunningAlignment(true);
      setIsPausedAlignment(false);
      setAlignmentStatusNote(null);

      const controller = new AbortController();
      abortControllerRef.current = controller;

      const indicesQueue = [...chunksToProcessIndices];
      const modelId = getResolvedModelId(settings);
      const pacingEnabled =
        settings.provider === 'gemini' && settings.geminiRateLimitPacingEnabled;
      const concurrency = pacingEnabled ? 1 : settings.concurrency;
      const minDelayMs =
        (settings.geminiAutoCalculateDelay
          ? 60 / Math.max(1, settings.geminiMaxRequestsPerMinute)
          : settings.geminiMinDelaySeconds) * 1000;
      const rateLimitKey = [
        settings.geminiMaxRequestsPerMinute,
        settings.geminiMaxTokensPerMinute,
        minDelayMs,
      ].join(':');
      if (
        pacingEnabled &&
        (!geminiRateLimiterRef.current || geminiRateLimiterRef.current.key !== rateLimitKey)
      ) {
        geminiRateLimiterRef.current = {
          key: rateLimitKey,
          limiter: new GeminiRateLimiter({
            maxRequestsPerMinute: settings.geminiMaxRequestsPerMinute,
            maxTokensPerMinute: settings.geminiMaxTokensPerMinute,
            minDelayMs,
          }),
        };
      }
      const rateLimiter = pacingEnabled ? geminiRateLimiterRef.current?.limiter : undefined;

      const processSingleChunk = async (chunkIdx: number) => {
        // Mark chunk processing
        updateCurrentProject((prev) => ({
          ...prev,
          chunks: prev.chunks.map((c) =>
            c.index === chunkIdx ? { ...c, status: 'processing', attempts: c.attempts + 1 } : c
          ),
        }));

        const chunkToAlign = currentProject.chunks.find((c) => c.index === chunkIdx);
        if (!chunkToAlign) return;

        try {
          const res =
            settings.provider === 'ollama-llm'
              ? await alignChunkWithOllama({
                  baseUrl: settings.ollamaBaseUrl,
                  modelId,
                  chunk: chunkToAlign,
                  totalChunks: currentProject.chunks.length,
                  signal: controller.signal,
                })
              : await alignChunkWithGemini({
                  apiKey: settings.apiKey,
                  modelId,
                  thinkingLevel: settings.thinkingLevel,
                  chunk: chunkToAlign,
                  totalChunks: currentProject.chunks.length,
                  signal: controller.signal,
                  onRetry: (attempt, delayMs, reason) => {
                    if (!/429|resource[_\s.-]*exhausted/i.test(reason)) {
                      setAlignmentStatusNote(
                        `Chunk #${chunkIdx + 1}: Temporary error. Retrying attempt ${attempt} in ${(
                          delayMs / 1000
                        ).toFixed(1)}s (${reason})`
                      );
                    }
                  },
                  onCooldown: (remainingMs) => {
                    setAlignmentStatusNote(
                      remainingMs === null
                        ? null
                        : `429 Cooldown: retrying chunk ${chunkIdx + 1} in ${Math.ceil(
                            remainingMs / 1000
                          )}s...`
                    );
                  },
                  rateLimiter,
                  onPacing: (snapshot) => {
                    if (!snapshot) {
                      setAlignmentStatusNote(null);
                      return;
                    }
                    const tokensK = Math.round(snapshot.tokens / 1000);
                    const maxTokensK = Math.round(snapshot.maxTokensPerMinute / 1000);
                    setAlignmentStatusNote(
                      `Pacing: waiting ${Math.ceil(snapshot.waitMs / 1000)}s (RPM: ${snapshot.requests}/${snapshot.maxRequestsPerMinute} | TPM: ${tokensK}K/${maxTokensK}K)`
                    );
                  },
                });

          // Mark completed & update segments
          updateCurrentProject((prev) => {
            const nextChunks = prev.chunks.map((c) =>
              c.index === chunkIdx
                ? {
                    ...c,
                    status: 'completed' as const,
                    segments: res.segments,
                    actualInputTokens: res.inputTokens,
                    actualOutputTokens: res.outputTokens,
                    error: undefined,
                  }
                : c
            );
            const stitched = stitchAlignedChunks(nextChunks);
            return {
              ...prev,
              chunks: nextChunks,
              segments: stitched,
            };
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            updateCurrentProject((prev) => ({
              ...prev,
              chunks: prev.chunks.map((c) =>
                c.index === chunkIdx ? { ...c, status: 'pending' } : c
              ),
            }));
            return;
          }

          const errorMsg = err instanceof Error ? err.message : String(err);
          updateCurrentProject((prev) => ({
            ...prev,
            chunks: prev.chunks.map((c) =>
              c.index === chunkIdx ? { ...c, status: 'failed', error: errorMsg } : c
            ),
          }));
        }
      };

      // Worker pool loop supporting concurrency 1-3
      const workers: Array<Promise<void>> = [];
      for (let i = 0; i < concurrency; i++) {
        workers.push(
          (async () => {
            while (indicesQueue.length > 0 && !controller.signal.aborted) {
              const nextIdx = indicesQueue.shift();
              if (nextIdx !== undefined) {
                await processSingleChunk(nextIdx);
              }
            }
          })()
        );
      }

      await Promise.all(workers);

      setIsRunningAlignment(false);
      abortControllerRef.current = null;
    },
    [currentProject, settings, updateCurrentProject]
  );

  const runEmbeddingQueue = async (batchIndices: number[]) => {
    if (
      !currentProject ||
      !currentProject.enDoc ||
      !currentProject.faDoc ||
      !isProviderConfigured(settings)
    ) {
      setIsSettingsOpen(true);
      return;
    }

    const prepared = prepareEmbeddingAlignment(
      currentProject.enDoc.normalizedText,
      currentProject.faDoc.normalizedText
    );
    setEmbeddingSentences({
      enSentences: prepared.enSentences,
      faSentences: prepared.faSentences,
    });

    const existingBatches =
      embeddingBatches.length === prepared.batches.length ? embeddingBatches : prepared.batches;
    setEmbeddingBatches(existingBatches);

    if (embeddingVectorsRef.current.en.length !== prepared.enSentences.length) {
      embeddingVectorsRef.current.en = new Array(prepared.enSentences.length);
    }
    if (embeddingVectorsRef.current.fa.length !== prepared.faSentences.length) {
      embeddingVectorsRef.current.fa = new Array(prepared.faSentences.length);
    }

    setIsRunningAlignment(true);
    setIsPausedAlignment(false);
    setAlignmentStatusNote(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const queue = [...batchIndices];
    const modelId = getResolvedModelId(settings);

    while (queue.length > 0 && !controller.signal.aborted) {
      const batchIndex = queue.shift();
      if (batchIndex === undefined) break;

      const batch =
        existingBatches.find((item) => item.index === batchIndex) ??
        prepared.batches.find((item) => item.index === batchIndex);
      if (!batch) continue;

      setEmbeddingBatches((prev) =>
        prev.map((item) =>
          item.index === batchIndex
            ? { ...item, status: 'processing', attempts: item.attempts + 1, error: undefined }
            : item
        )
      );

      setAlignmentStatusNote(
        `Embedding batch ${batchIndex + 1}/${prepared.batches.length}...`
      );

      const sentences =
        batch.side === 'en'
          ? prepared.enSentences.slice(batch.sentenceStart, batch.sentenceEnd)
          : prepared.faSentences.slice(batch.sentenceStart, batch.sentenceEnd);

      try {
        const vectors = await embedSentencesBatch({
          baseUrl: settings.ollamaBaseUrl,
          modelId,
          inputs: sentences,
          signal: controller.signal,
        });

        if (batch.side === 'en') {
          vectors.forEach((vector, offset) => {
            embeddingVectorsRef.current.en[batch.sentenceStart + offset] = vector;
          });
        } else {
          vectors.forEach((vector, offset) => {
            embeddingVectorsRef.current.fa[batch.sentenceStart + offset] = vector;
          });
        }

        setEmbeddingBatches((prev) =>
          prev.map((item) =>
            item.index === batchIndex
              ? { ...item, status: 'completed', error: undefined }
              : item
          )
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setEmbeddingBatches((prev) =>
            prev.map((item) =>
              item.index === batchIndex ? { ...item, status: 'pending' } : item
            )
          );
          break;
        }

        const errorMsg =
          err instanceof Error ? err.message : String(err);
        setEmbeddingBatches((prev) =>
          prev.map((item) =>
            item.index === batchIndex
              ? { ...item, status: 'failed', error: errorMsg || OLLAMA_CONNECTION_ERROR }
              : item
          )
        );
      }
    }

    if (!controller.signal.aborted) {
      setEmbeddingBatches((prev) => {
        const allCompleted =
          prev.length > 0 &&
          prev.every((item) => item.status === 'completed');

        if (allCompleted) {
          const enVectors = embeddingVectorsRef.current.en;
          const faVectors = embeddingVectorsRef.current.fa;
          if (
            enVectors.length === prepared.enSentences.length &&
            faVectors.length === prepared.faSentences.length &&
            enVectors.every(Boolean) &&
            faVectors.every(Boolean)
          ) {
            const segments = alignSentencesWithDP(
              prepared.enSentences,
              enVectors,
              prepared.faSentences,
              faVectors
            );
            updateCurrentProject((projectPrev) => ({
              ...projectPrev,
              segments,
              chunks: projectPrev.chunks,
            }));
            setAlignmentStatusNote(
              `Embedding alignment complete — ${segments.length.toLocaleString()} sentence pairs generated.`
            );
          }
        }
        return prev;
      });
    }

    setIsRunningAlignment(false);
    abortControllerRef.current = null;
  };

  const handleStartOrResumeAlignment = () => {
    if (!currentProject) return;
    if (settings.provider === 'ollama-embed') {
      void runEmbeddingQueue(
        embeddingBatches
          .filter((batch) => batch.status === 'pending' || batch.status === 'failed')
          .map((batch) => batch.index)
      );
      return;
    }
    const pendingOrFailed = currentProject.chunks
      .filter((c) => c.status === 'pending' || c.status === 'failed')
      .map((c) => c.index);
    void runAlignmentQueue(pendingOrFailed);
  };

  const handlePauseAlignment = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsRunningAlignment(false);
    setIsPausedAlignment(true);
    setAlignmentStatusNote('Alignment paused by user.');
  };

  const handleRetryFailed = () => {
    if (!currentProject) return;
    if (settings.provider === 'ollama-embed') {
      const failedIndices = embeddingBatches
        .filter((batch) => batch.status === 'failed')
        .map((batch) => batch.index);
      void runEmbeddingQueue(failedIndices);
      return;
    }
    const failedIndices = currentProject.chunks
      .filter((c) => c.status === 'failed')
      .map((c) => c.index);
    void runAlignmentQueue(failedIndices);
  };

  const handleRetrySingleChunk = (chunkIndex: number) => {
    if (settings.provider === 'ollama-embed') {
      void runEmbeddingQueue([chunkIndex]);
      return;
    }
    void runAlignmentQueue([chunkIndex]);
  };

  const handleResetAllChunks = () => {
    if (settings.provider === 'ollama-embed' && currentProject?.enDoc && currentProject.faDoc) {
      const prepared = prepareEmbeddingAlignment(
        currentProject.enDoc.normalizedText,
        currentProject.faDoc.normalizedText
      );
      setEmbeddingSentences({
        enSentences: prepared.enSentences,
        faSentences: prepared.faSentences,
      });
      setEmbeddingBatches(prepared.batches);
      updateCurrentProject((prev) => ({ ...prev, segments: [] }));
      return;
    }
    updateCurrentProject((prev) => ({
      ...prev,
      chunks: prev.chunks.map((c) => ({
        ...c,
        status: 'pending',
        segments: undefined,
        error: undefined,
        attempts: 0,
      })),
      segments: [],
    }));
  };

  const handleSaveSettings = (
    nextSettings: AppSettings,
    projectMeta: {
      name: string;
      domain: string;
      sourceTitle: string;
      targetWordsPerChunk: number;
    }
  ) => {
    setSettings(nextSettings);
    saveSettings(nextSettings);
    updateCurrentProject((prev) => ({
      ...prev,
      name: projectMeta.name,
      domain: projectMeta.domain,
      sourceTitle: projectMeta.sourceTitle,
      targetWordsPerChunk:
        nextSettings.provider === 'ollama-llm'
          ? projectMeta.targetWordsPerChunk
          : prev.targetWordsPerChunk,
      chunks:
        nextSettings.provider === 'ollama-llm' &&
        projectMeta.targetWordsPerChunk !== prev.targetWordsPerChunk &&
        prev.enDoc &&
        prev.faDoc
          ? rechunkDocs(
              prev.enDoc,
              prev.faDoc,
              projectMeta.targetWordsPerChunk,
              prev.overlapRatio
            )
          : prev.chunks,
      segments:
        nextSettings.provider === 'ollama-llm' &&
        projectMeta.targetWordsPerChunk !== prev.targetWordsPerChunk
          ? []
          : prev.segments,
    }));
  };

  const handleCreateProject = (name: string) => {
    const proj = createNewProject(name, settings.domain, settings.sourceTitle);
    saveProjectToDb(proj).catch((err) => console.error('Failed to create project:', err));
    setProjects((prev) => [proj, ...prev]);
    setCurrentProject(proj);
    setActiveProjectIdInStorage(proj.id);
  };

  const handleDeleteProject = (id: string) => {
    deleteProjectFromDb(id).catch((err) => console.error('Failed to delete project:', err));
    const nextList = projects.filter((p) => p.id !== id);
    setProjects(nextList);
    if (currentProject?.id === id && nextList.length > 0) {
      setCurrentProject(nextList[0]);
      setActiveProjectIdInStorage(nextList[0].id);
    }
  };

  const handleSelectProject = (id: string) => {
    const proj = projects.find((p) => p.id === id);
    if (proj) {
      setCurrentProject(proj);
      setActiveProjectIdInStorage(proj.id);
    }
  };

  if (!currentProject) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-center text-xs text-slate-500">Loading CorpusBuilder workspace…</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        activeStep={currentProject.activeStep}
        onSelectStep={(step) => updateCurrentProject((p) => ({ ...p, activeStep: step }))}
        projectName={currentProject.name}
        provider={settings.provider}
        isConfigured={isProviderConfigured(settings)}
        hasChunks={currentProject.chunks.length > 0}
        segmentCount={currentProject.segments.length}
        isSaving={isSaving}
        theme={settings.theme}
        onToggleTheme={() =>
          setSettings((s) => {
            const nextTheme = s.theme === 'dark' ? 'light' : 'dark';
            saveSettings({ ...s, theme: nextTheme });
            return { ...s, theme: nextTheme };
          })
        }
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenProjects={() => setIsProjectsOpen(true)}
      />

      <main className="pb-12">
        {currentProject.activeStep === 'upload' && (
          <UploadChunkStep
            enDoc={currentProject.enDoc}
            faDoc={currentProject.faDoc}
            chunks={currentProject.chunks}
            costEstimate={costEstimate}
            provider={settings.provider}
            targetWordsPerChunk={currentProject.targetWordsPerChunk}
            overlapRatio={currentProject.overlapRatio}
            onUploadDoc={handleUploadDoc}
            onLoadSample={handleLoadSample}
            onUpdateChunkConfig={handleUpdateChunkConfig}
            onProceedToAlign={() =>
              updateCurrentProject((p) => ({ ...p, activeStep: 'align' }))
            }
          />
        )}

        {currentProject.activeStep === 'align' && (
          <AlignmentStep
            provider={settings.provider}
            chunks={currentProject.chunks}
            embeddingBatches={embeddingBatches}
            enSentenceCount={embeddingSentences.enSentences.length}
            faSentenceCount={embeddingSentences.faSentences.length}
            hasDocs={Boolean(currentProject.enDoc && currentProject.faDoc)}
            segmentCount={currentProject.segments.length}
            isRunning={isRunningAlignment}
            isPaused={isPausedAlignment}
            statusNote={alignmentStatusNote}
            concurrency={
              settings.provider === 'gemini' && settings.geminiRateLimitPacingEnabled
                ? 1
                : settings.concurrency
            }
            lockConcurrency={
              settings.provider === 'gemini' && settings.geminiRateLimitPacingEnabled
            }
            modelId={getResolvedModelId(settings)}
            thinkingLevel={settings.thinkingLevel}
            isConfigured={isProviderConfigured(settings)}
            onChangeConcurrency={(n) => {
              setSettings((s) => {
                saveSettings({ ...s, concurrency: n });
                return { ...s, concurrency: n };
              });
            }}
            onStartOrResume={handleStartOrResumeAlignment}
            onPause={handlePauseAlignment}
            onRetryFailed={handleRetryFailed}
            onRetrySingleItem={handleRetrySingleChunk}
            onResetAll={handleResetAllChunks}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onProceedToProofread={() =>
              updateCurrentProject((p) => ({ ...p, activeStep: 'proofread' }))
            }
          />
        )}

        {currentProject.activeStep === 'proofread' && (
          <ProofreadStep
            segments={currentProject.segments}
            onUpdateSegments={(nextSegments: AlignedSegment[]) =>
              updateCurrentProject((p) => ({ ...p, segments: nextSegments }))
            }
            onProceedToExport={() =>
              updateCurrentProject((p) => ({ ...p, activeStep: 'export' }))
            }
          />
        )}

        {currentProject.activeStep === 'export' && (
          <ExportStep
            segments={currentProject.segments}
            projectName={currentProject.name}
            domain={currentProject.domain}
            sourceTitle={currentProject.sourceTitle}
            onOpenSettings={() => setIsSettingsOpen(true)}
          />
        )}
      </main>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        projectName={currentProject.name}
        projectDomain={currentProject.domain}
        projectSourceTitle={currentProject.sourceTitle}
        targetWordsPerChunk={currentProject.targetWordsPerChunk}
        onSave={handleSaveSettings}
      />

      <ProjectsModal
        isOpen={isProjectsOpen}
        onClose={() => setIsProjectsOpen(false)}
        projects={projects}
        activeProjectId={currentProject.id}
        onSelectProject={handleSelectProject}
        onCreateProject={handleCreateProject}
        onDeleteProject={handleDeleteProject}
      />
    </div>
  );
};
