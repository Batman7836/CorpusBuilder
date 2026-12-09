import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlignmentStep } from './components/AlignmentStep';
import { ExportStep } from './components/ExportStep';
import { ProofreadStep } from './components/ProofreadStep';
import { SettingsModal } from './components/SettingsModal';
import { TopBar } from './components/TopBar';
import { UploadChunkStep } from './components/UploadChunkStep';
import { ChapterSidebar } from './components/ChapterSidebar';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { addFolioTextToChapter } from './services/folioSplit/ingest';
import type { DetectedChapter, FolioLanguage, TextDirection } from './services/folioSplit/types';
import {
  createChapter,
  createProject,
  deleteChapter as deleteChapterFromDb,
  getResolvedModelId,
  isProviderConfigured,
  listChapters,
  listProjects,
  loadSettings,
  saveChapter,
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
  Chapter,
  ChunkPair,
  CorpusProject,
  EmbeddingBatchJob,
  Project,
  SourceDocument,
} from './types/corpus';
import { buildProportionalChunks, calculateCostEstimate } from './utils/chunker';
import { normalizeEnglishText, normalizePersianText } from './utils/persian';
import { GeminiRateLimiter } from './utils/rateLimiter';
import { SAMPLE_EN_TEXT, SAMPLE_FA_TEXT } from './utils/sampleCorpus';

const FolioSplitStudio = lazy(() =>
  import('./components/FolioSplitStudio').then((module) => ({ default: module.FolioSplitStudio }))
);

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [projects, setProjects] = useState<Project[]>([]);
  const [chaptersByProject, setChaptersByProject] = useState<Record<string, Chapter[]>>({});
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [currentProject, setCurrentProject] = useState<CorpusProject | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFolioSplitOpen, setIsFolioSplitOpen] = useState(false);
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

  const refreshProjects = useCallback(async () => {
    const loaded = await listProjects();
    const grouped = await Promise.all(
      loaded.map(async (project) => [project.id, await listChapters(project.id)] as const)
    );
    setProjects(loaded);
    setChaptersByProject(Object.fromEntries(grouped));
  }, []);

  // Load projects from IndexedDB on startup; the dashboard is the landing view.
  useEffect(() => {
    let isMounted = true;
    listProjects()
      .then((loaded) => {
        if (isMounted) setProjects(loaded);
        return Promise.all(
          loaded.map(async (project) => [project.id, await listChapters(project.id)] as const)
        );
      })
      .then((grouped) => {
        if (isMounted) setChaptersByProject(Object.fromEntries(grouped));
      })
      .catch((err) => console.error('Failed to load project database:', err));
    return () => {
      isMounted = false;
    };
  }, []);

  // Auto-save project changes to IndexedDB
  const updateCurrentProject = useCallback(
    (updater: (prev: CorpusProject) => CorpusProject) => {
      setCurrentProject((prev) => {
        if (!prev) return null;
        const next = updater(prev);
        const chapter = chapters.find((item) => item.id === prev.id);
        if (!chapter) return next;
        const savedChapter: Chapter = {
          ...chapter,
          enFileName: next.enDoc?.fileName ?? chapter.enFileName,
          faFileName: next.faDoc?.fileName ?? chapter.faFileName,
          enDoc: next.enDoc,
          faDoc: next.faDoc,
          chunks: next.chunks,
          segments: next.segments,
          status:
            chapter.status === 'proofread'
              ? 'proofread'
              : next.chunks.some((chunk) => chunk.status === 'processing')
                ? 'aligning'
                : next.chunks.some((chunk) => chunk.status === 'failed')
                  ? 'error'
                  : next.segments.length > 0
                    ? 'aligned'
                    : next.enDoc !== prev.enDoc || next.faDoc !== prev.faDoc
                      ? 'draft'
                      : chapter.status,
          targetWordsPerChunk: next.targetWordsPerChunk,
          overlapRatio: next.overlapRatio,
          activeStep: next.activeStep,
          updatedAt: Date.now(),
        };
        setChapters((items) => items.map((item) => item.id === savedChapter.id ? savedChapter : item));
        setChaptersByProject((items) => ({
          ...items,
          [savedChapter.projectId]: (items[savedChapter.projectId] ?? []).map((item) =>
            item.id === savedChapter.id ? savedChapter : item
          ),
        }));
        setIsSaving(true);
        saveChapter(savedChapter)
          .then(() => setActiveProject((project) => project ? { ...project, updatedAt: Date.now() } : project))
          .catch((err) => console.error('Failed to auto-save chapter:', err))
          .finally(() => setIsSaving(false));
        return next;
      });
    },
    [chapters]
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

  const handleSetChapterTitle = (title: string) => {
    const chapter = chapters.find((item) => item.id === activeChapterId);
    if (!chapter || !activeProject) return;
    const updated = { ...chapter, title, updatedAt: Date.now() };
    setChapters((items) => items.map((item) => item.id === updated.id ? updated : item));
    setChaptersByProject((items) => ({
      ...items,
      [activeProject.id]: (items[activeProject.id] ?? []).map((item) => item.id === updated.id ? updated : item),
    }));
    void saveChapter(updated).catch((error) => console.error('Failed to save section name:', error));
  };

  const handleUploadDoc = (lang: 'en' | 'fa', doc: SourceDocument) => {
    const chapter = chapters.find((item) => item.id === activeChapterId);
    if (chapter?.title === 'New Section') {
      const suggestedTitle = doc.fileName
        .replace(/\.[^.]+$/, '')
        .replace(/(?:[_\s.-]+)(?:en|fa|english|persian|farsi)$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      if (suggestedTitle) handleSetChapterTitle(suggestedTitle);
    }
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

      if (!controller.signal.aborted) {
        updateCurrentProject((prev) =>
          prev.chunks.length > 0 && prev.chunks.every((chunk) => chunk.status === 'completed')
            ? { ...prev, activeStep: 'proofread' }
            : prev
        );
      }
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
              activeStep: 'proofread',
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
    if (activeProject) {
      const updatedProject = {
        ...activeProject,
        title: projectMeta.name,
        domain: projectMeta.domain,
        sourceMetadata: projectMeta.sourceTitle,
      };
      setActiveProject(updatedProject);
      setProjects((items) => items.map((item) => item.id === updatedProject.id ? updatedProject : item));
      void saveProjectToDb(updatedProject).catch((err) =>
        console.error('Failed to save project metadata:', err)
      );
    }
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

  const toWorkspaceProject = (project: Project, chapter: Chapter): CorpusProject => ({
    id: chapter.id,
    name: project.title,
    domain: project.domain,
    sourceTitle: project.sourceMetadata,
    createdAt: project.createdAt,
    updatedAt: chapter.updatedAt,
    activeStep: chapter.activeStep ?? 'upload',
    targetWordsPerChunk: chapter.targetWordsPerChunk ?? 1600,
    overlapRatio: chapter.overlapRatio ?? 0.15,
    enDoc: chapter.enDoc ?? null,
    faDoc: chapter.faDoc ?? null,
    chunks: chapter.chunks ?? [],
    segments: chapter.segments,
  });

  const activateProject = async (project: Project) => {
    let projectChapters = await listChapters(project.id);
    if (projectChapters.length === 0) {
      const firstChapter = createChapter(project.id, 0);
      await saveChapter(firstChapter);
      projectChapters = [firstChapter];
    }
    const chapter = projectChapters[0];
    setActiveProject(project);
    setActiveProjectIdInStorage(project.id);
    setChapters(projectChapters);
    setChaptersByProject((items) => ({ ...items, [project.id]: projectChapters }));
    setActiveChapterId(chapter.id);
    setCurrentProject(toWorkspaceProject(project, chapter));
  };

  const handleCreateProject = async (title: string, domain: string, sourceMetadata: string) => {
    const project = createProject(title, domain, sourceMetadata);
    await saveProjectToDb(project);
    setProjects((items) => [project, ...items]);
    await activateProject(project);
    await refreshProjects();
  };

  const handleOpenProject = (project: Project) => {
    void activateProject(project).catch((error) =>
      window.alert(`Could not open project: ${error instanceof Error ? error.message : String(error)}`)
    );
  };

  const handleBackToProjects = () => {
    if (isRunningAlignment) return;
    setIsFolioSplitOpen(false);
    setActiveProject(null);
    setChapters([]);
    setActiveChapterId(null);
    setCurrentProject(null);
    void refreshProjects().catch((error) => console.error('Failed to refresh projects:', error));
  };

  const handleAddChapter = async () => {
    if (!activeProject || isRunningAlignment) return;
    const chapter = createChapter(activeProject.id, chapters.length);
    await saveChapter(chapter);
    setChapters((items) => [...items, chapter]);
    setChaptersByProject((items) => ({
      ...items,
      [activeProject.id]: [...(items[activeProject.id] ?? []), chapter],
    }));
    setActiveChapterId(chapter.id);
    setCurrentProject(toWorkspaceProject(activeProject, chapter));
  };

  const handleImportFolioChapters = async (
    selected: Array<{ chapter: DetectedChapter; text: string }>,
    sourceBookFileName: string,
    sourceFileSize: number,
    language: FolioLanguage,
    direction: TextDirection,
    destinationProjectId: string | null
  ) => {
    if (selected.length === 0) throw new Error('Select at least one non-empty chapter to import.');
    let targetProject = destinationProjectId
      ? projects.find((project) => project.id === destinationProjectId)
      : undefined;
    if (destinationProjectId && !targetProject) {
      targetProject = await (async () => {
        const allProjects = await listProjects();
        return allProjects.find((project) => project.id === destinationProjectId);
      })();
      if (!targetProject) throw new Error('The selected corpus project no longer exists.');
    }
    if (!targetProject) {
      const title = sourceBookFileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Imported Book';
      targetProject = createProject(title, 'Literature', sourceBookFileName);
      await saveProjectToDb(targetProject);
      setProjects((items) => [targetProject!, ...items]);
    }

    const existingChapters = await listChapters(targetProject.id);
    const imported = selected.map(({ chapter, text }, index) =>
      addFolioTextToChapter(
        createChapter(targetProject!.id, existingChapters.length + index, chapter.title),
        chapter,
        text,
        sourceBookFileName,
        sourceFileSize,
        language,
        direction
      )
    );
    await Promise.all(imported.map(saveChapter));
    const allChapters = [...existingChapters, ...imported];
    setChaptersByProject((items) => ({ ...items, [targetProject!.id]: allChapters }));
    await activateProject(targetProject);
    const lastImported = imported[imported.length - 1];
    setChapters(allChapters);
    setActiveChapterId(lastImported.id);
    setCurrentProject(toWorkspaceProject(targetProject, lastImported));
    await refreshProjects();
  };

  const handleSelectChapter = (chapter: Chapter) => {
    if (!activeProject || isRunningAlignment) return;
    setActiveChapterId(chapter.id);
    setCurrentProject(toWorkspaceProject(activeProject, chapter));
  };

  const handleRenameChapter = async (chapter: Chapter) => {
    if (isRunningAlignment) return;
    const title = window.prompt('Section name', chapter.title)?.trim();
    if (!title || title === chapter.title) return;
    const updated = { ...chapter, title, updatedAt: Date.now() };
    await saveChapter(updated);
    setChapters((items) => items.map((item) => item.id === chapter.id ? updated : item));
    setChaptersByProject((items) => ({
      ...items,
      [chapter.projectId]: (items[chapter.projectId] ?? []).map((item) => item.id === chapter.id ? updated : item),
    }));
  };

  const handleMoveChapter = async (chapter: Chapter, direction: -1 | 1) => {
    if (isRunningAlignment) return;
    const index = chapters.findIndex((item) => item.id === chapter.id);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= chapters.length) return;
    const reordered = [...chapters];
    [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
    const normalized = reordered.map((item, order) => ({ ...item, order }));
    await Promise.all(normalized.map(saveChapter));
    setChapters(normalized);
    setChaptersByProject((items) => ({ ...items, [chapter.projectId]: normalized }));
  };

  const handleRealignChapter = async (chapter: Chapter) => {
    if (isRunningAlignment) return;
    const reset: Chapter = {
      ...chapter,
      status: 'draft',
      segments: [],
      activeStep: chapter.enDoc && chapter.faDoc ? 'align' : 'upload',
      chunks: (chapter.chunks ?? []).map((chunk) => ({
        ...chunk,
        status: 'pending',
        segments: undefined,
        error: undefined,
        attempts: 0,
      })),
    };
    await saveChapter(reset);
    setChapters((items) => items.map((item) => item.id === chapter.id ? reset : item));
    setChaptersByProject((items) => ({
      ...items,
      [chapter.projectId]: (items[chapter.projectId] ?? []).map((item) => item.id === chapter.id ? reset : item),
    }));
    if (activeProject) setCurrentProject(toWorkspaceProject(activeProject, reset));
    setActiveChapterId(reset.id);
  };

  const handleDeleteChapter = async (chapter: Chapter) => {
    if (isRunningAlignment) return;
    if (!window.confirm(`Delete section "${chapter.title}"? This cannot be undone.`)) return;
    await deleteChapterFromDb(chapter.id);
    const remaining = chapters
      .filter((item) => item.id !== chapter.id)
      .map((item, order) => ({ ...item, order }));
    await Promise.all(remaining.map(saveChapter));
    setChapters(remaining);
    setChaptersByProject((items) => ({ ...items, [chapter.projectId]: remaining }));
    if (activeChapterId === chapter.id) {
      const next = remaining[0] ?? null;
      setActiveChapterId(next?.id ?? null);
      setCurrentProject(activeProject && next ? toWorkspaceProject(activeProject, next) : null);
    }
  };

  const handleUpdateCombinedSegments = (segments: AlignedSegment[]) => {
    const grouped = new Map<string, AlignedSegment[]>();
    for (const segment of segments) {
      const chapterId = segment.chapterId;
      if (!chapterId) continue;
      const list = grouped.get(chapterId) ?? [];
      list.push({ ...segment, chapterId: undefined, chapterTitle: undefined });
      grouped.set(chapterId, list);
    }
    const updated = chapters.map((chapter) => ({
      ...chapter,
      segments: grouped.get(chapter.id) ?? (chapter.segments.length ? [] : chapter.segments),
    }));
    setChapters(updated);
    setChaptersByProject((items) => activeProject
      ? { ...items, [activeProject.id]: updated }
      : items);
    for (const chapter of updated) {
      if (grouped.has(chapter.id) || chapter.segments.length > 0) {
        void saveChapter(chapter).catch((error) => console.error('Failed to save proofread edits:', error));
      }
    }
    const current = updated.find((chapter) => chapter.id === activeChapterId);
    if (current && currentProject) {
      setCurrentProject({ ...currentProject, segments: current.segments });
    }
  };

  if (!activeProject) {
    return (
      <div className="min-h-screen bg-slate-50 font-sans text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {isFolioSplitOpen ? (
          <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading PDF splitter…</div>}>
            <FolioSplitStudio
              projects={projects}
              activeProjectId={null}
              onBack={() => setIsFolioSplitOpen(false)}
              onAddChapters={handleImportFolioChapters}
            />
          </Suspense>
        ) : (
          <ProjectsDashboard
            projects={projects}
            chaptersByProject={chaptersByProject}
            onOpenProject={handleOpenProject}
            onCreateProject={handleCreateProject}
            onRefresh={refreshProjects}
            onOpenBookSplitter={() => setIsFolioSplitOpen(true)}
          />
        )}
      </div>
    );
  }

  const activeChapter = chapters.find((chapter) => chapter.id === activeChapterId) ?? null;
  const combinedSegments = chapters.flatMap((chapter) =>
    chapter.segments.map((segment) => ({
      ...segment,
      chapterId: chapter.id,
      chapterTitle: chapter.title,
    }))
  );
  const toggleProofread = () => {
    if (!activeChapter) return;
    const updated = {
      ...activeChapter,
      status: activeChapter.status === 'proofread' ? 'aligned' as const : 'proofread' as const,
      updatedAt: Date.now(),
    };
    setChapters((items) => items.map((item) => item.id === updated.id ? updated : item));
    setChaptersByProject((items) => ({ ...items, [updated.projectId]: chapters.map((item) => item.id === updated.id ? updated : item) }));
    void saveChapter(updated).catch((error) => console.error('Failed to update proofreading status:', error));
  };

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:flex">
      <ChapterSidebar
        project={activeProject}
        chapters={chapters}
        activeChapterId={activeChapterId}
        onBack={handleBackToProjects}
        onSelect={handleSelectChapter}
        onAdd={() => void handleAddChapter().catch((error) => window.alert(`Could not add chapter: ${String(error)}`))}
        onRename={(chapter) => void handleRenameChapter(chapter).catch((error) => window.alert(`Could not rename chapter: ${String(error)}`))}
        onMove={(chapter, direction) => void handleMoveChapter(chapter, direction).catch((error) => window.alert(`Could not reorder chapters: ${String(error)}`))}
        onRealign={(chapter) => void handleRealignChapter(chapter).catch((error) => window.alert(`Could not reset chapter: ${String(error)}`))}
        onDelete={(chapter) => void handleDeleteChapter(chapter).catch((error) => window.alert(`Could not delete chapter: ${String(error)}`))}
        onExport={() => {
          if (currentProject) updateCurrentProject((project) => ({ ...project, activeStep: 'export' }));
        }}
      />

      <section className="min-w-0 flex-1">
        {currentProject && (
          <>
            <TopBar
              activeStep={currentProject.activeStep}
              onSelectStep={(step) => updateCurrentProject((project) => ({ ...project, activeStep: step }))}
              projectName={activeProject.title}
              provider={settings.provider}
              isConfigured={isProviderConfigured(settings)}
              hasChunks={currentProject.chunks.length > 0}
              segmentCount={currentProject.segments.length}
              isSaving={isSaving}
              theme={settings.theme}
              onToggleTheme={() =>
                setSettings((current) => {
                  const nextTheme = current.theme === 'dark' ? 'light' : 'dark';
                  saveSettings({ ...current, theme: nextTheme });
                  return { ...current, theme: nextTheme };
                })
              }
              onOpenSettings={() => setIsSettingsOpen(true)}
              onOpenProjects={handleBackToProjects}
              onOpenBookSplitter={() => setIsFolioSplitOpen(true)}
            />

            <main className="pb-12">
              {isFolioSplitOpen ? (
                <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading PDF splitter…</div>}>
                  <FolioSplitStudio
                    projects={projects}
                    activeProjectId={activeProject.id}
                    onBack={() => setIsFolioSplitOpen(false)}
                    onAddChapters={handleImportFolioChapters}
                  />
                </Suspense>
              ) : (
                <>
              {currentProject.activeStep === 'upload' && (
                <UploadChunkStep
                  enDoc={currentProject.enDoc}
                  faDoc={currentProject.faDoc}
                  chunks={currentProject.chunks}
                  costEstimate={costEstimate}
                  provider={settings.provider}
                  targetWordsPerChunk={currentProject.targetWordsPerChunk}
                  overlapRatio={currentProject.overlapRatio}
                  sectionTitle={activeChapter?.title}
                  onSectionTitleChange={handleSetChapterTitle}
                  onUploadDoc={handleUploadDoc}
                  onLoadSample={handleLoadSample}
                  onUpdateChunkConfig={handleUpdateChunkConfig}
                  onProceedToAlign={() => updateCurrentProject((project) => ({ ...project, activeStep: 'align' }))}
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
                  concurrency={settings.provider === 'gemini' && settings.geminiRateLimitPacingEnabled ? 1 : settings.concurrency}
                  lockConcurrency={settings.provider === 'gemini' && settings.geminiRateLimitPacingEnabled}
                  modelId={getResolvedModelId(settings)}
                  thinkingLevel={settings.thinkingLevel}
                  isConfigured={isProviderConfigured(settings)}
                  onChangeConcurrency={(n) => {
                    setSettings((current) => {
                      saveSettings({ ...current, concurrency: n });
                      return { ...current, concurrency: n };
                    });
                  }}
                  onStartOrResume={handleStartOrResumeAlignment}
                  onPause={handlePauseAlignment}
                  onRetryFailed={handleRetryFailed}
                  onRetrySingleItem={handleRetrySingleChunk}
                  onResetAll={handleResetAllChunks}
                  onOpenSettings={() => setIsSettingsOpen(true)}
                  onProceedToProofread={() => updateCurrentProject((project) => ({ ...project, activeStep: 'proofread' }))}
                />
              )}

              {currentProject.activeStep === 'proofread' && (
                <ProofreadStep
                  segments={currentProject.segments}
                  combinedSegments={combinedSegments}
                  onUpdateSegments={(nextSegments) => updateCurrentProject((project) => ({ ...project, segments: nextSegments }))}
                  onUpdateCombinedSegments={handleUpdateCombinedSegments}
                  chapterTitle={activeChapter?.title}
                  enFileName={activeChapter?.enFileName}
                  faFileName={activeChapter?.faFileName}
                  isProofread={activeChapter?.status === 'proofread'}
                  onToggleProofread={toggleProofread}
                  onProceedToExport={() => updateCurrentProject((project) => ({ ...project, activeStep: 'export' }))}
                />
              )}

              {currentProject.activeStep === 'export' && (
                <ExportStep
                  segments={currentProject.segments}
                  chapters={chapters}
                  activeChapterId={activeChapterId}
                  projectName={activeProject.title}
                  domain={activeProject.domain}
                  sourceTitle={activeProject.title}
                  onOpenSettings={() => setIsSettingsOpen(true)}
                />
              )}
                </>
              )}
            </main>

            <SettingsModal
              isOpen={isSettingsOpen}
              onClose={() => setIsSettingsOpen(false)}
              settings={settings}
              projectName={activeProject.title}
              projectDomain={activeProject.domain}
              projectSourceTitle={activeProject.sourceMetadata}
              targetWordsPerChunk={currentProject.targetWordsPerChunk}
              onSave={handleSaveSettings}
            />
          </>
        )}

        {!currentProject && (
          <div className="flex min-h-[50vh] items-center justify-center p-8 text-center">
            <div>
              <h2 className="text-lg font-semibold">No chapter selected</h2>
              <p className="mt-1 text-sm text-slate-500">Add a chapter or section to this project to begin.</p>
              <button onClick={() => void handleAddChapter()} className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Add Chapter / Section</button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
