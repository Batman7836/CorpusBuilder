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
  listProjects,
  loadSettings,
  saveProject as saveProjectToDb,
  saveSettings,
  setActiveProjectId as setActiveProjectIdInStorage,
} from './services/db';
import { alignChunkWithGemini, stitchAlignedChunks } from './services/geminiAligner';
import type {
  AlignedSegment,
  AppSettings,
  ChunkPair,
  CorpusProject,
  SourceDocument,
} from './types/corpus';
import { buildProportionalChunks, calculateCostEstimate } from './utils/chunker';
import { normalizeEnglishText, normalizePersianText } from './utils/persian';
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

  const abortControllerRef = useRef<AbortController | null>(null);

  // Synchronize dark/light theme class on document element
  useEffect(() => {
    if (settings.theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [settings.theme]);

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

  // Alignment Queue Loop
  const runAlignmentQueue = useCallback(
    async (chunksToProcessIndices: number[]) => {
      if (!currentProject || !settings.apiKey.trim()) {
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
      const concurrency = settings.concurrency;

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
          const res = await alignChunkWithGemini({
            apiKey: settings.apiKey,
            modelId,
            thinkingLevel: settings.thinkingLevel,
            chunk: chunkToAlign,
            totalChunks: currentProject.chunks.length,
            signal: controller.signal,
            onRetry: (attempt, delayMs, reason) => {
              setAlignmentStatusNote(
                `Chunk #${chunkIdx + 1}: Rate limited/temporary error. Retrying attempt ${attempt} in ${(
                  delayMs / 1000
                ).toFixed(1)}s (${reason})`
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

  const handleStartOrResumeAlignment = () => {
    if (!currentProject) return;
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
    const failedIndices = currentProject.chunks
      .filter((c) => c.status === 'failed')
      .map((c) => c.index);
    void runAlignmentQueue(failedIndices);
  };

  const handleRetrySingleChunk = (chunkIndex: number) => {
    void runAlignmentQueue([chunkIndex]);
  };

  const handleResetAllChunks = () => {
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
    projectMeta: { name: string; domain: string; sourceTitle: string }
  ) => {
    setSettings(nextSettings);
    saveSettings(nextSettings);
    updateCurrentProject((prev) => ({
      ...prev,
      name: projectMeta.name,
      domain: projectMeta.domain,
      sourceTitle: projectMeta.sourceTitle,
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
        hasApiKey={Boolean(settings.apiKey.trim())}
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
            chunks={currentProject.chunks}
            segmentCount={currentProject.segments.length}
            isRunning={isRunningAlignment}
            isPaused={isPausedAlignment}
            statusNote={alignmentStatusNote}
            concurrency={settings.concurrency}
            modelId={getResolvedModelId(settings)}
            thinkingLevel={settings.thinkingLevel}
            hasApiKey={Boolean(settings.apiKey.trim())}
            onChangeConcurrency={(n) => {
              setSettings((s) => {
                saveSettings({ ...s, concurrency: n });
                return { ...s, concurrency: n };
              });
            }}
            onStartOrResume={handleStartOrResumeAlignment}
            onPause={handlePauseAlignment}
            onRetryFailed={handleRetryFailed}
            onRetrySingleChunk={handleRetrySingleChunk}
            onResetAllChunks={handleResetAllChunks}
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
