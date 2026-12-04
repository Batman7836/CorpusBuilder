import React from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, BookOpen, Check, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Chapter, Project } from '../types/corpus';

interface ChapterSidebarProps {
  project: Project;
  chapters: Chapter[];
  activeChapterId: string | null;
  onBack: () => void;
  onSelect: (chapter: Chapter) => void;
  onAdd: () => void;
  onRename: (chapter: Chapter) => void;
  onMove: (chapter: Chapter, direction: -1 | 1) => void;
  onRealign: (chapter: Chapter) => void;
  onDelete: (chapter: Chapter) => void;
  onExport: () => void;
}

const statusLabel: Record<Chapter['status'], string> = {
  draft: 'Draft',
  aligning: 'Aligning…',
  aligned: 'Aligned',
  proofread: 'Proofread ✓',
  error: 'Error',
};

const statusClass: Record<Chapter['status'], string> = {
  draft: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  aligning: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
  aligned: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200',
  proofread: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200',
  error: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200',
};

export const ChapterSidebar: React.FC<ChapterSidebarProps> = ({
  project,
  chapters,
  activeChapterId,
  onBack,
  onSelect,
  onAdd,
  onRename,
  onMove,
  onRealign,
  onDelete,
  onExport,
}) => (
  <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-[65px] lg:h-[calc(100vh-65px)] lg:w-72 lg:border-r lg:border-b-0">
    <div className="border-b border-slate-200 p-4 dark:border-slate-800">
      <button onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
        <ArrowLeft className="h-3.5 w-3.5" /> All Projects
      </button>
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <BookOpen className="h-4 w-4 shrink-0 text-indigo-500" />
        <span className="truncate">{project.title}</span>
      </h2>
      <button onClick={onAdd} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700">
        <Plus className="h-4 w-4" /> Add Chapter / Section
      </button>
    </div>

    <div className="flex-1 space-y-2 overflow-y-auto p-3">
      {chapters.map((chapter, index) => (
        <div
          key={chapter.id}
          className={`rounded-xl border p-3 transition ${
            chapter.id === activeChapterId
              ? 'border-indigo-400 bg-indigo-50/70 dark:border-indigo-500/60 dark:bg-indigo-950/30'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <button type="button" onClick={() => onSelect(chapter)} className="w-full text-left">
            <div className="flex items-start justify-between gap-2">
              <span className="truncate text-xs font-semibold">{chapter.title}</span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold ${statusClass[chapter.status]}`}>
                {statusLabel[chapter.status]}
              </span>
            </div>
            <p className="mt-1 text-[10px] text-slate-500">{chapter.segments.length.toLocaleString()} segments</p>
          </button>
          <div className="mt-2 flex items-center justify-between border-t border-slate-200/70 pt-2 dark:border-slate-700">
            <div className="flex gap-0.5">
              <button disabled={index === 0} title="Move up" onClick={() => onMove(chapter, -1)} className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30 dark:hover:bg-slate-800"><ArrowUp className="h-3.5 w-3.5" /></button>
              <button disabled={index === chapters.length - 1} title="Move down" onClick={() => onMove(chapter, 1)} className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30 dark:hover:bg-slate-800"><ArrowDown className="h-3.5 w-3.5" /></button>
              <button title="Rename" onClick={() => onRename(chapter)} className="rounded p-1 text-slate-500 hover:bg-white dark:hover:bg-slate-800"><Pencil className="h-3.5 w-3.5" /></button>
              <button title="Re-align this chapter" onClick={() => onRealign(chapter)} className="rounded p-1 text-slate-500 hover:bg-white dark:hover:bg-slate-800"><RefreshCw className="h-3.5 w-3.5" /></button>
            </div>
            <button title="Delete chapter" onClick={() => onDelete(chapter)} className="rounded p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        </div>
      ))}
      {chapters.length === 0 && (
        <p className="px-2 py-6 text-center text-xs text-slate-500">Add your first chapter to begin.</p>
      )}
    </div>

    <div className="border-t border-slate-200 p-3 dark:border-slate-800">
      <button onClick={onExport} className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300">
        <Check className="h-4 w-4" /> Project Summary / Full Export
      </button>
    </div>
  </aside>
);
