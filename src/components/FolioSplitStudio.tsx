import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileArchive,
  FileText,
  Loader2,
  Plus,
  UploadCloud,
} from 'lucide-react';
import type { Project } from '../types/corpus';
import {
  detectChapters,
  inspectBookPdf,
} from '../services/folioSplit/pdf';
import { detectPageDecision } from '../services/folioSplit/detection';
import { extractChapterText } from '../services/folioSplit/chapters';
import {
  downloadChapter,
  downloadSelectedZip,
  getCleanChapterText,
  type FolioExportOptions,
} from '../services/folioSplit/exports';
import type {
  DetectedChapter,
  FolioLanguage,
  FolioPdf,
  PageDecision,
  PageOverride,
  TextDirection,
} from '../services/folioSplit/types';

interface FolioChapterText {
  chapter: DetectedChapter;
  text: string;
}

interface FolioSplitStudioProps {
  projects: Project[];
  activeProjectId: string | null;
  onBack: () => void;
  onAddChapters: (
    chapters: FolioChapterText[],
    sourceBookFileName: string,
    sourceFileSize: number,
    language: FolioLanguage,
    direction: TextDirection,
    projectId: string | null
  ) => Promise<void>;
}

type PreviewTab = 'preview' | 'text';
type TextScope = 'page' | 'chapter';

const fieldClass =
  'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const buttonClass =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';

function getDefaultFilename(language: FolioLanguage): string {
  return language === 'fa' ? 'Chapter {n}_FA' : 'Chapter {n}_EN';
}

function lineForPreview(page: FolioPdf['pages'][number], decision: PageDecision, stripPageNumbers: boolean): string {
  if (decision.kind === 'dropped') return '';
  return page.lines
    .filter((line) => decision.kind !== 'partial' || decision.cutLine === null || line.top < decision.cutLine)
    .filter((line) => !stripPageNumbers || !/^\s*[-–—[\]()]*\s*(?:page\s*)?[0-9۰-۹٠-٩]{1,5}\s*[-–—[\]()]*\s*$/i.test(line.text))
    .map((line) => line.text)
    .join('\n');
}

export const FolioSplitStudio: React.FC<FolioSplitStudioProps> = ({
  projects,
  activeProjectId,
  onBack,
  onAddChapters,
}) => {
  const [book, setBook] = useState<FolioPdf | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [chapters, setChapters] = useState<DetectedChapter[]>([]);
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [overrides, setOverrides] = useState<PageOverride[]>([]);
  const [cutLines, setCutLines] = useState<number[]>([]);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('preview');
  const [textScope, setTextScope] = useState<TextScope>('page');
  const [languageChoice, setLanguageChoice] = useState<'auto' | FolioLanguage>('auto');
  const [directionChoice, setDirectionChoice] = useState<'auto' | TextDirection>('auto');
  const [chapterPattern, setChapterPattern] = useState('');
  const [filenameTemplate, setFilenameTemplate] = useState(getDefaultFilename('en'));
  const [bodyFontSize, setBodyFontSize] = useState(10);
  const [footnoteDelta, setFootnoteDelta] = useState(1.5);
  const [stripFootnotes, setStripFootnotes] = useState(true);
  const [stripPageNumbers, setStripPageNumbers] = useState(true);
  const [projectId, setProjectId] = useState(activeProjectId ?? '');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [draggingCutLine, setDraggingCutLine] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const language = languageChoice === 'auto' ? book?.language ?? 'en' : languageChoice;
  const direction = directionChoice === 'auto'
    ? (language === 'fa' ? 'rtl' : 'ltr')
    : directionChoice;
  const automaticDecisions = useMemo(() => book?.pages.map((page) =>
    detectPageDecision(
      page,
      bodyFontSize,
      direction,
      book.horizontalRules[page.pageNumber - 1] ?? [],
      { footnoteDelta, stripFootnotes },
      book.pageBodyMargins[page.pageNumber - 1]
    )
  ) ?? [], [book, bodyFontSize, direction, footnoteDelta, stripFootnotes]);
  const effectiveDecisions = useMemo<PageDecision[]>(() => automaticDecisions.map((decision, index) => {
    const override = overrides[index] ?? 'auto';
    if (override === 'keep') return { kind: 'clean', cutLine: null, reason: 'Kept by user.', poemPreserved: false };
    if (override === 'drop') return { kind: 'dropped', cutLine: 0, reason: 'Dropped by user.', poemPreserved: false };
    if (override === 'partial') {
      return {
        kind: 'partial',
        cutLine: (cutLines[index] ?? 0.75) * (book?.pages[index]?.height ?? 1000),
        reason: 'Masked by user.',
        poemPreserved: false,
      };
    }
    return decision;
  }), [automaticDecisions, book, cutLines, overrides]);

  const activeChapter = chapters.find((chapter) => chapter.id === activeChapterId) ?? null;
  const selectedChapters = chapters.filter((chapter) => chapter.selected);
  const chapterPatternError = useMemo(() => {
    if (!chapterPattern.trim()) return '';
    try {
      new RegExp(chapterPattern, 'i');
      return '';
    } catch (patternError) {
      return patternError instanceof Error ? patternError.message : String(patternError);
    }
  }, [chapterPattern]);
  const currentPage = book?.pages[pageNumber - 1] ?? null;
  const currentDecision = effectiveDecisions[pageNumber - 1] ?? null;
  const exportOptions: FolioExportOptions = {
    overrides,
    cutLines,
    decisions: effectiveDecisions,
    stripPageNumbers,
  };
  const previewText = useMemo(() => {
    if (!book || !currentPage || !currentDecision) return '';
    if (textScope === 'page') return lineForPreview(currentPage, currentDecision, stripPageNumbers);
    if (!activeChapter) return '';
    return getCleanChapterText(activeChapter, book, exportOptions);
  }, [book, currentPage, currentDecision, textScope, activeChapter, overrides, cutLines, effectiveDecisions, stripPageNumbers]);

  useEffect(() => {
    if (!book || !canvasRef.current || !currentPage) return;
    let cancelled = false;
    let renderTask: ReturnType<Awaited<ReturnType<FolioPdf['document']['getPage']>>['render']> | undefined;
    void book.document.getPage(pageNumber).then((page) => {
      if (cancelled || !canvasRef.current) return;
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1.4, Math.max(0.7, 720 / base.width));
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (!canvas || !context) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      renderTask = page.render({ canvas, canvasContext: context, viewport });
      return renderTask.promise;
    }).catch((renderError: unknown) => {
      if (!cancelled) setError(renderError instanceof Error ? renderError.message : String(renderError));
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [book, pageNumber, currentPage]);

  useEffect(() => {
    if (!book) return;
    return () => {
      void book.loadingTask.destroy();
    };
  }, [book]);

  useEffect(() => {
    if (!book) return;
    const found = detectChapters(book.pages, language, chapterPattern);
    setChapters((previous) => {
      const previousSelection = new Map(previous.map((chapter) => [chapter.id, chapter.selected]));
      const detected = found.map((chapter) => ({
        ...chapter,
        selected: previousSelection.get(chapter.id) ?? chapter.selected,
      }));
      return [...detected, ...previous.filter((chapter) => chapter.manual)];
    });
    setActiveChapterId((current) => current && found.some((chapter) => chapter.id === current)
      ? current
      : found[0]?.id ?? null);
  }, [book, language, chapterPattern]);

  const loadBook = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Choose a PDF book.');
      return;
    }
    setBusy(true);
    setError('');
    setProgress('Reading PDF…');
    setFileName(file.name);
    setFileSize(file.size);
    try {
      const next = await inspectBookPdf(file, (current, total) => {
        setProgress(`Inspecting page ${current} of ${total}…`);
      }, { footnoteDelta, stripFootnotes });
      setBook(next);
      setLanguageChoice('auto');
      setDirectionChoice('auto');
      setFilenameTemplate(getDefaultFilename(next.language));
      setBodyFontSize(next.bodyFontSize);
      setOverrides(new Array(next.pages.length).fill('auto'));
      setCutLines(next.pages.map((page, index) =>
        next.decisions[index]?.cutLine === null || next.decisions[index]?.cutLine === undefined
          ? 0.75
          : next.decisions[index].cutLine! / page.height
      ));
      setPageNumber(1);
      setProgress('');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
      setProgress('');
    } finally {
      setBusy(false);
    }
  };

  const updateChapter = (id: string, updater: (chapter: DetectedChapter) => DetectedChapter) => {
    setChapters((items) => items.map((chapter) => chapter.id === id ? updater(chapter) : chapter));
  };

  const addManualChapter = () => {
    if (!book) return;
    const number = chapters.length + 1;
    const chapter: DetectedChapter = {
      id: `manual-${Date.now()}`,
      number,
      title: `Chapter ${number}`,
      startPage: pageNumber,
      endPage: book.pages.length,
      startLine: 0,
      endLine: null,
      selected: true,
      manual: true,
    };
    setChapters((items) => [...items, chapter]);
    setActiveChapterId(chapter.id);
  };

  const setCutLineAtPointer = (clientY: number) => {
    const bounds = previewRef.current?.getBoundingClientRect();
    if (!bounds || !book?.pages[pageNumber - 1]) return;
    const ratio = Math.min(0.98, Math.max(0.05, (clientY - bounds.top) / bounds.height));
    setCutLines((items) => items.map((value, index) => index === pageNumber - 1 ? ratio : value));
    setOverrides((items) => items.map((value, index) => index === pageNumber - 1 ? 'partial' : value));
  };

  const setPageOverride = (override: PageOverride) => {
    setOverrides((items) => items.map((value, index) => index === pageNumber - 1 ? override : value));
  };

  const chapterForExport = (chapter: DetectedChapter): DetectedChapter => ({
    ...chapter,
    title: filenameTemplate
      .replaceAll('{n}', String(chapter.number))
      .replaceAll('{title}', chapter.title)
      .replace(/[\s.]+$/, '') || chapter.title,
  });

  const downloadOne = async (kind: 'masked' | 'clean' | 'text') => {
    if (!book || !activeChapter) return;
    setBusy(true);
    setError('');
    try {
      await downloadChapter(kind, chapterForExport(activeChapter), book, exportOptions);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : String(downloadError));
    } finally {
      setBusy(false);
    }
  };

  const downloadZip = async () => {
    if (!book || selectedChapters.length === 0) return;
    setBusy(true);
    setError('');
    try {
      await downloadSelectedZip(selectedChapters.map(chapterForExport), book, exportOptions);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : String(downloadError));
    } finally {
      setBusy(false);
    }
  };

  const addToCorpus = async () => {
    if (!book || selectedChapters.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const extracted = selectedChapters.map((chapter) => ({
        chapter,
        text: extractChapterText(chapter, book.pages, effectiveDecisions, stripPageNumbers),
      })).filter(({ text }) => text.trim().length > 0);
      await onAddChapters(extracted, fileName, fileSize, language, direction, projectId || null);
      onBack();
    } catch (ingestError) {
      setError(ingestError instanceof Error ? ingestError.message : String(ingestError));
    } finally {
      setBusy(false);
    }
  };

  const selectedPageCount = selectedChapters.reduce(
    (total, chapter) => total + Math.max(0, chapter.endPage - chapter.startPage + 1),
    0
  );
  const partialCount = effectiveDecisions.filter((decision) => decision.kind === 'partial').length;
  const droppedCount = effectiveDecisions.filter((decision) => decision.kind === 'dropped').length;
  const keptCount = effectiveDecisions.filter((decision) => decision.kind === 'clean').length;
  const strippedCount = partialCount + droppedCount;
  const cutLineRatio = currentDecision?.kind === 'partial'
    ? currentDecision.cutLine === null
      ? 0.75
      : currentDecision.cutLine / (currentPage?.height ?? 1)
    : cutLines[pageNumber - 1] ?? 0.75;

  return (
    <main className="mx-auto max-w-[1800px] px-3 py-4 sm:px-5">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button type="button" onClick={onBack} className={`${buttonClass} border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}>
            <ArrowLeft className="h-4 w-4" /> Back to corpus
          </button>
          <div>
            <h1 className="text-lg font-bold">Split Book PDF</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Inspect chapters, remove footnotes, and import clean text.</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          {book && <span>{book.pages.length} pages · {language.toUpperCase()} · {direction.toUpperCase()}</span>}
          <input ref={uploadRef} type="file" accept=".pdf,application/pdf" className="hidden" onChange={(event) => void loadBook(event.target.files?.[0])} />
          <button type="button" disabled={busy} onClick={() => uploadRef.current?.click()} className={`${buttonClass} bg-indigo-600 text-white hover:bg-indigo-700`}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
            {book ? 'Replace PDF' : 'Import Book PDF'}
          </button>
        </div>
      </header>

      {error && <div role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">{error}</div>}
      {progress && <div className="mb-3 flex items-center gap-2 text-xs text-indigo-600"><Loader2 className="h-4 w-4 animate-spin" />{progress}</div>}

      {!book ? (
        <button type="button" onClick={() => uploadRef.current?.click()} className="flex min-h-[65vh] w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-white/70 text-center transition hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-900/50">
          <UploadCloud className="h-10 w-10 text-slate-400" />
          <span className="mt-3 font-semibold">Choose a PDF book to split</span>
          <span className="mt-1 text-xs text-slate-500">The PDF is processed locally in your browser.</span>
        </button>
      ) : (
        <div className="grid min-h-[calc(100vh-150px)] gap-3 xl:grid-cols-[270px_minmax(420px,1fr)_290px]">
          <aside className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 p-3 dark:border-slate-800">
              <p className="truncate text-xs font-semibold" title={fileName}>{fileName}</p>
              <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg bg-slate-50 p-2 dark:bg-slate-800"><b className="block text-sm">{chapters.length}</b><span className="text-[10px] text-slate-500">Chapters</span></div>
                <div className="rounded-lg bg-emerald-50 p-2 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"><b className="block text-sm">{keptCount}</b><span className="text-[10px]">Kept pages</span></div>
                <div className="rounded-lg bg-rose-50 p-2 text-rose-800 dark:bg-rose-950/30 dark:text-rose-200"><b className="block text-sm">{strippedCount}</b><span className="text-[10px]">Stripped pages</span></div>
              </div>
              <div className="mt-3 flex items-center justify-between text-[11px]">
                <span className="font-semibold">Select chapters</span>
                <span className="flex gap-2">
                  <button type="button" className="text-indigo-600 hover:underline" onClick={() => setChapters((items) => items.map((chapter) => ({ ...chapter, selected: true })))}>All</button>
                  <button type="button" className="text-indigo-600 hover:underline" onClick={() => setChapters((items) => items.map((chapter) => ({ ...chapter, selected: false })))}>None</button>
                </span>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {chapters.map((chapter) => (
                <div key={chapter.id} className={`rounded-lg border p-2 ${activeChapterId === chapter.id ? 'border-indigo-300 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-950/30' : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}>
                  <div className="flex items-start gap-2">
                    <input type="checkbox" checked={chapter.selected} onChange={(event) => updateChapter(chapter.id, (item) => ({ ...item, selected: event.target.checked }))} aria-label={`Select ${chapter.title}`} className="mt-1 accent-indigo-600" />
                    <button type="button" onClick={() => setActiveChapterId(chapter.id)} className="min-w-0 flex-1 text-left">
                      <span className="block truncate text-xs font-semibold" dir={language === 'fa' ? 'rtl' : 'ltr'}>{chapter.title}</span>
                      <span className="text-[10px] text-slate-500">Chapter {chapter.number} · pp. {chapter.startPage}–{chapter.endPage}</span>
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1.5 pl-5">
                    <label className="text-[9px] text-slate-500">Start<input type="number" min={1} max={book.pages.length} value={chapter.startPage} onChange={(event) => updateChapter(chapter.id, (item) => {
                      const startPage = Math.max(1, Math.min(book.pages.length, Number(event.target.value) || 1));
                      return { ...item, startPage, endPage: Math.max(item.endPage, startPage), startLine: startPage === item.startPage ? item.startLine : 0, endLine: startPage === item.startPage ? item.endLine : null, manual: startPage === item.startPage ? item.manual : true };
                    })} className={`${fieldClass} mt-0.5 !py-1`} /></label>
                    <label className="text-[9px] text-slate-500">End<input type="number" min={chapter.startPage} max={book.pages.length} value={chapter.endPage} onChange={(event) => updateChapter(chapter.id, (item) => ({ ...item, endPage: Math.max(item.startPage, Math.min(book.pages.length, Number(event.target.value) || item.startPage)), endLine: null }))} className={`${fieldClass} mt-0.5 !py-1`} /></label>
                  </div>
                  <div className="mt-1 pl-5">
                    <input aria-label="Chapter title" dir={language === 'fa' ? 'rtl' : 'ltr'} value={chapter.title} onChange={(event) => updateChapter(chapter.id, (item) => ({ ...item, title: event.target.value }))} className={`${fieldClass} !py-1`} />
                  </div>
                </div>
              ))}
              <button type="button" onClick={addManualChapter} className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 py-2 text-xs font-semibold text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:text-slate-300">
                <Plus className="h-3.5 w-3.5" /> Add chapter
              </button>
            </div>
            <div className="border-t border-slate-200 p-3 text-[10px] text-slate-500 dark:border-slate-800">
              Selected {selectedChapters.length} chapters · {selectedPageCount} pages
            </div>
          </aside>

          <section className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
              <div className="flex gap-1">
                <button type="button" onClick={() => setPreviewTab('preview')} className={`${buttonClass} ${previewTab === 'preview' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>Visual Preview</button>
                <button type="button" onClick={() => setPreviewTab('text')} className={`${buttonClass} ${previewTab === 'text' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>Clean Text</button>
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={pageNumber <= 1} onClick={() => setPageNumber((value) => value - 1)} className={`${buttonClass} border border-slate-200 px-2 dark:border-slate-700`}>‹</button>
                <label className="text-[11px] text-slate-500">Page <input type="number" min={1} max={book.pages.length} value={pageNumber} onChange={(event) => setPageNumber(Math.min(book.pages.length, Math.max(1, Number(event.target.value) || 1)))} className="w-14 rounded border border-slate-300 bg-white px-1.5 py-1 text-center text-xs dark:border-slate-700 dark:bg-slate-950" /> / {book.pages.length}</label>
                <button type="button" disabled={pageNumber >= book.pages.length} onClick={() => setPageNumber((value) => value + 1)} className={`${buttonClass} border border-slate-200 px-2 dark:border-slate-700`}>›</button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
              <div className="flex flex-wrap gap-1">
                {([
                  ['auto', 'Auto'],
                  ['keep', 'Keep All'],
                  ['partial', 'Partial Mask'],
                  ['drop', 'Drop Page'],
                ] as Array<[PageOverride, string]>).map(([override, label]) => (
                  <button key={override} type="button" onClick={() => setPageOverride(override)} className={`${buttonClass} ${overrides[pageNumber - 1] === override ? 'bg-indigo-600 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{label}</button>
                ))}
              </div>
              {currentDecision && <span className="text-[10px] text-slate-500">{currentDecision.reason}</span>}
            </div>
            <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-slate-100 p-4 dark:bg-slate-950/60">
              {previewTab === 'preview' ? (
                <div
                  ref={previewRef}
                  className="relative mx-auto w-full max-w-[760px] select-none bg-white shadow-lg"
                  onPointerMove={(event) => { if (draggingCutLine) setCutLineAtPointer(event.clientY); }}
                  onPointerUp={() => setDraggingCutLine(false)}
                  onPointerCancel={() => setDraggingCutLine(false)}
                  onPointerLeave={() => setDraggingCutLine(false)}
                >
                  <canvas ref={canvasRef} className="block h-auto w-full" />
                  {currentDecision?.kind === 'dropped' && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 text-sm font-bold text-white">Page dropped from clean text</div>
                  )}
                  {currentDecision?.kind === 'partial' && (
                    <>
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-[repeating-linear-gradient(135deg,rgba(239,68,68,.22)_0px,rgba(239,68,68,.22)_7px,rgba(255,255,255,.52)_7px,rgba(255,255,255,.52)_14px)]" style={{ top: `${Math.min(98, Math.max(2, cutLineRatio * 100))}%` }} />
                      <button
                        type="button"
                        aria-label="Drag footnote cut line"
                        onPointerDown={(event) => {
                          event.preventDefault();
                          setDraggingCutLine(true);
                          event.currentTarget.setPointerCapture(event.pointerId);
                        }}
                        className="absolute inset-x-0 z-10 h-5 -translate-y-1/2 cursor-row-resize touch-none bg-transparent"
                        style={{ top: `${cutLineRatio * 100}%` }}
                      >
                        <span className="absolute inset-x-0 top-1/2 h-0.5 bg-red-600 shadow-[0_0_0_1px_white]" />
                        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">DRAG CUT LINE</span>
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className={`min-h-full w-full max-w-[760px] whitespace-pre-wrap rounded-lg bg-white p-6 text-sm leading-7 text-slate-800 shadow-sm dark:bg-slate-900 dark:text-slate-100 ${language === 'fa' ? 'font-persian' : ''}`} dir={direction}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
                    <span className="font-semibold">{textScope === 'page' ? `Page ${pageNumber}` : activeChapter?.title ?? 'Select a chapter'}</span>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => setTextScope('page')} className={`${buttonClass} ${textScope === 'page' ? 'bg-indigo-600 text-white' : 'border border-slate-200 dark:border-slate-700'}`}>This Page</button>
                      <button type="button" onClick={() => setTextScope('chapter')} className={`${buttonClass} ${textScope === 'chapter' ? 'bg-indigo-600 text-white' : 'border border-slate-200 dark:border-slate-700'}`}>Full Chapter</button>
                    </div>
                  </div>
                  {previewText || <span className="text-slate-400">No clean text available for this page.</span>}
                </div>
              )}
            </div>
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-3 py-2 text-[10px] text-slate-500 dark:border-slate-800">
              <span>Body {bodyFontSize.toFixed(1)} pt · {book.bodyLeftMargin.toFixed(0)} / {book.bodyRightMargin.toFixed(0)} pt margins · {book.bodyLineWidth.toFixed(0)} pt line width</span>
              <span>{currentPage?.text.length.toLocaleString()} extracted characters</span>
            </footer>
          </section>

          <aside className="space-y-3">
            <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">Detection settings</h2>
              <label className="mb-2 block space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Filename template
                <input value={filenameTemplate} onChange={(event) => setFilenameTemplate(event.target.value)} className={fieldClass} />
                <span className="font-normal text-slate-400">{'{n}'} chapter number · {'{title}'} detected title</span>
              </label>
              <div className="mb-2 grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">Language
                  <select value={languageChoice} onChange={(event) => {
                    const value = event.target.value as 'auto' | FolioLanguage;
                    setLanguageChoice(value);
                    setFilenameTemplate(getDefaultFilename(value === 'auto' ? book.language : value));
                  }} className={fieldClass}>
                    <option value="auto">Auto ({book.language})</option><option value="en">English</option><option value="fa">Persian</option>
                  </select>
                </label>
                <label className="space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">Direction
                  <select value={directionChoice} onChange={(event) => setDirectionChoice(event.target.value as 'auto' | TextDirection)} className={fieldClass}>
                    <option value="auto">Auto ({direction})</option><option value="ltr">LTR</option><option value="rtl">RTL</option>
                  </select>
                </label>
              </div>
              <label className="mb-2 block space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">Chapter header regex
                <input value={chapterPattern} onChange={(event) => setChapterPattern(event.target.value)} placeholder="Optional custom pattern" className={fieldClass} />
                {chapterPatternError && <span className="block font-normal text-rose-600">{chapterPatternError}</span>}
              </label>
              <label className="mb-2 block space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Body font size: {bodyFontSize.toFixed(1)} pt
                <input type="range" min={Math.max(4, book.bodyFontSize - 4)} max={book.bodyFontSize + 4} step="0.5" value={bodyFontSize} onChange={(event) => setBodyFontSize(Number(event.target.value))} className="w-full accent-indigo-600" />
              </label>
              <label className="mb-2 block space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                Footnote font delta: {footnoteDelta.toFixed(1)} pt
                <input type="range" min="0.5" max="5" step="0.5" value={footnoteDelta} onChange={(event) => setFootnoteDelta(Number(event.target.value))} className="w-full accent-indigo-600" />
              </label>
              <div className="space-y-1.5 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-800">
                <label className="flex items-center gap-2"><input type="checkbox" checked={stripFootnotes} onChange={(event) => setStripFootnotes(event.target.checked)} className="accent-indigo-600" /> Strip footnotes and continuations</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={stripPageNumbers} onChange={(event) => setStripPageNumbers(event.target.checked)} className="accent-indigo-600" /> Strip isolated page numbers</label>
              </div>
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Export and ingest</h2>
              <label className="mb-3 block space-y-1 text-[10px] font-semibold text-slate-600 dark:text-slate-300">Add chapters to project
                <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className={fieldClass}>
                  <option value="">Create project from book name</option>
                  {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
                </select>
              </label>
              <button type="button" disabled={busy || selectedChapters.length === 0} onClick={() => void addToCorpus()} className={`${buttonClass} mb-2 w-full bg-indigo-600 py-2.5 text-white hover:bg-indigo-700`}>
                <FileText className="h-4 w-4" /> Add Selected Chapters to Corpus
              </button>
              <p className="mb-3 text-[10px] leading-relaxed text-slate-500">Imports {selectedChapters.length} cleaned chapter texts into IndexedDB as {language.toUpperCase()} source documents.</p>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" disabled={busy || !activeChapter} onClick={() => void downloadOne('masked')} className={`${buttonClass} border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}><Download className="h-3.5 w-3.5" /> Masked PDF</button>
                <button type="button" disabled={busy || !activeChapter} onClick={() => void downloadOne('clean')} className={`${buttonClass} border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}><Download className="h-3.5 w-3.5" /> Clean PDF</button>
                <button type="button" disabled={busy || !activeChapter} onClick={() => void downloadOne('text')} className={`${buttonClass} border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}><Download className="h-3.5 w-3.5" /> Plain text</button>
                <button type="button" disabled={busy || selectedChapters.length === 0} onClick={() => void downloadZip()} className={`${buttonClass} border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}><FileArchive className="h-3.5 w-3.5" /> Selected ZIP</button>
              </div>
              {stripPageNumbers && <p className="mt-2 text-[9px] text-slate-400">Detected page numbers are excluded from clean text previews and exports.</p>}
            </section>
          </aside>
        </div>
      )}
    </main>
  );
};
