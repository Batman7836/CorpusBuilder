import React, { useMemo, useState } from 'react';
import {
  Archive,
  Download,
  FileCode2,
} from 'lucide-react';
import type { AlignedSegment } from '../types/corpus';
import type { Chapter } from '../types/corpus';
import {
  buildAntPConcZip,
  buildTmx14b,
  prepareAntPConcLines,
  sanitizeProjectSlug,
  triggerBlobDownload,
} from '../utils/export';

interface ExportStepProps {
  segments: AlignedSegment[];
  chapters?: Chapter[];
  activeChapterId?: string | null;
  projectName: string;
  domain: string;
  sourceTitle: string;
  onOpenSettings: () => void;
}

export const ExportStep: React.FC<ExportStepProps> = ({
  segments,
  chapters,
  activeChapterId,
  projectName,
  domain,
  sourceTitle,
  onOpenSettings,
}) => {
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [scope, setScope] = useState<'all' | 'proofread' | 'current'>('all');

  const slug = useMemo(() => sanitizeProjectSlug(projectName), [projectName]);
  const selectedChapters = useMemo(() => {
    const ordered = [...(chapters ?? [])].sort((a, b) => a.order - b.order);
    if (scope === 'proofread') return ordered.filter((chapter) => chapter.status === 'proofread');
    if (scope === 'current') return ordered.filter((chapter) => chapter.id === activeChapterId);
    return ordered;
  }, [chapters, scope, activeChapterId]);
  const selectedSegments = useMemo(
    () =>
      chapters
        ? selectedChapters.flatMap((chapter) =>
            chapter.segments.map((segment) => ({
              ...segment,
              chapterTitle: chapter.title,
            }))
          )
        : segments,
    [chapters, selectedChapters, segments]
  );

  const antPConcPreview = useMemo(
    () => prepareAntPConcLines(selectedSegments, projectName, includeEmpty),
    [selectedSegments, projectName, includeEmpty]
  );

  const tmxResult = useMemo(
    () => buildTmx14b(selectedSegments, { domain, sourceTitle, includeEmpty }),
    [selectedSegments, domain, sourceTitle, includeEmpty]
  );

  const handleDownloadAntPConc = async () => {
    setIsZipping(true);
    try {
      const res = await buildAntPConcZip(selectedSegments, projectName, includeEmpty);
      triggerBlobDownload(res.blob, res.fileName);
    } catch (err) {
      alert(`Failed to build AntPConc ZIP: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsZipping(false);
    }
  };

  const handleDownloadTmx = () => {
    const blob = new Blob([tmxResult.xml], { type: 'application/xml;charset=utf-8' });
    triggerBlobDownload(blob, `${slug}_tmx14b.tmx`);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          4. Dual Export Module
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Export your proofread parallel corpus for concordancers (AntPConc) and Translation Memory tools (Trados Studio, memoQ, Phrase, Smartcat).
        </p>
      </div>

      {/* Global Export Options */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
            Export scope
            <select
              value={scope}
              onChange={(event) => setScope(event.target.value as typeof scope)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="all">All Chapters (in order)</option>
              <option value="proofread">Proofread Chapters Only</option>
              <option value="current">Current Chapter Only</option>
            </select>
          </label>
          <div className="flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={includeEmpty}
                onChange={(e) => setIncludeEmpty(e.target.checked)}
                className="h-4 w-4 rounded-md border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-950"
              />
              <span>Include empty/unaligned segments in exports</span>
            </label>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Corpus Metadata:</span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {domain || 'General'}
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {sourceTitle || 'Untitled'}
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Edit in Settings
            </button>
          </div>
          <p className="mt-4 rounded-lg bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200">
            Exporting {selectedChapters.length} {selectedChapters.length === 1 ? 'chapter' : 'chapters'} · {selectedSegments.length.toLocaleString()} aligned segments
          </p>
        </div>
      </div>

      {/* Export Cards Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Card 1: AntPConc ZIP Export */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300">
                <Archive className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  AntPConc / Line-Aligned ZIP
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Dual UTF-8 <code>.txt</code> files (`{slug}_en.txt` &amp; `{slug}_fa.txt`)
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              Generates two plain text files where internal newlines are replaced with single spaces, ensuring that <strong>Line N in English maps 1:1 to Line N in Persian</strong> for concordancers like AntPConc or ParaConc.
            </p>

            <div className="rounded-xl bg-slate-50 p-3.5 text-xs dark:bg-slate-800/50">
              <div className="flex justify-between text-slate-700 dark:text-slate-300 font-medium">
                <span>Aligned Output Lines:</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  {antPConcPreview.enLines.length.toLocaleString()} lines
                </span>
              </div>
              {antPConcPreview.skippedCount > 0 && (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                  Skipped {antPConcPreview.skippedCount} incomplete/empty rows
                </p>
              )}
            </div>

            {/* Line-level sample preview */}
            {antPConcPreview.enLines.length > 0 && (
              <div className="space-y-1.5 text-[11px]">
                <p className="font-semibold text-slate-500">Sample Line 1:</p>
                <div className="rounded-lg bg-slate-50 p-2 font-mono text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                  <strong>EN:</strong> {antPConcPreview.enLines[0].slice(0, 110)}…
                </div>
                <div dir="rtl" className="font-persian rounded-lg bg-slate-50 p-2 text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                  <strong>FA:</strong> {antPConcPreview.faLines[0].slice(0, 110)}…
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={isZipping || antPConcPreview.enLines.length === 0}
            onClick={handleDownloadAntPConc}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 py-3 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>Download AntPConc Bundle (.zip)</span>
          </button>
        </div>

        {/* Card 2: TMX 1.4b Export */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                <FileCode2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Trados &amp; memoQ (TMX 1.4b)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Standard Translation Memory eXchange (`srclang="en-US"`, `fa-IR`)
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              Valid XML 1.4b file with proper entity escaping (<code>&amp;lt;</code>, <code>&amp;amp;</code>) and embedded metadata tags:
              <code>&lt;prop type=&quot;x-Domain&quot;&gt;</code> and <code>&lt;prop type=&quot;x-Source&quot;&gt;</code> for domain penalties in CAT tools.
            </p>

            <div className="rounded-xl bg-slate-50 p-3.5 text-xs dark:bg-slate-800/50">
              <div className="flex justify-between text-slate-700 dark:text-slate-300 font-medium">
                <span>Translation Units (&lt;tu&gt;):</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  {tmxResult.unitCount.toLocaleString()} TUs
                </span>
              </div>
              {tmxResult.skippedCount > 0 && (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                  Skipped {tmxResult.skippedCount} incomplete/empty TUs
                </p>
              )}
            </div>

            {/* XML snippet preview */}
            <div className="space-y-1.5 text-[11px]">
              <p className="font-semibold text-slate-500">TMX XML Snippet Preview:</p>
              <pre className="max-h-24 overflow-x-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[10px] text-indigo-300 leading-tight">
                {tmxResult.xml.slice(0, 320)}…
              </pre>
            </div>
          </div>

          <button
            type="button"
            disabled={tmxResult.unitCount === 0}
            onClick={handleDownloadTmx}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>Download TMX 1.4b File (.tmx)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
