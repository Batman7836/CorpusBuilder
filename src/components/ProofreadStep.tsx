import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Filter,
  GitMerge,
  Plus,
  Scissors,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AlignedSegment,
  ConfidenceFilter,
  ConfidenceLevel,
  LanguageSide,
  MergeMode,
  ShiftDirection,
} from '../types/corpus';
import {
  deleteRow,
  filterSegments,
  insertEmptyRowAfter,
  mergeRowDown,
  shiftCell,
  splitRow,
} from '../utils/proofreadOps';

interface ProofreadStepProps {
  segments: AlignedSegment[];
  onUpdateSegments: (next: AlignedSegment[]) => void;
  combinedSegments?: AlignedSegment[];
  onUpdateCombinedSegments?: (next: AlignedSegment[]) => void;
  chapterTitle?: string;
  enFileName?: string;
  faFileName?: string;
  isProofread?: boolean;
  onToggleProofread?: () => void;
  onProceedToExport: () => void;
}

export const ProofreadStep: React.FC<ProofreadStepProps> = ({
  segments,
  onUpdateSegments,
  combinedSegments,
  onUpdateCombinedSegments,
  chapterTitle,
  enFileName,
  faFileName,
  isProofread = false,
  onToggleProofread,
  onProceedToExport,
}) => {
  const [view, setView] = useState<'chapter' | 'all'>('chapter');
  const [confidenceFilter, setConfidenceFilter] = useState<ConfidenceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingCell, setEditingCell] = useState<{ id: string; side: LanguageSide } | null>(null);
  const [editingText, setEditingText] = useState('');
  const [splitMenuIndex, setSplitMenuIndex] = useState<number | null>(null);

  const parentRef = useRef<HTMLDivElement>(null);

  const displaySegments = view === 'all' && combinedSegments ? combinedSegments : segments;
  const commitSegments = (next: AlignedSegment[]) => {
    if (view === 'all' && combinedSegments && onUpdateCombinedSegments) {
      onUpdateCombinedSegments(next);
    } else {
      onUpdateSegments(next);
    }
  };

  // Filter segments while maintaining original array index mapping
  const filteredItems = useMemo(
    () => filterSegments(displaySegments, confidenceFilter, searchQuery),
    [displaySegments, confidenceFilter, searchQuery]
  );

  const rowVirtualizer = useVirtualizer({
    count: filteredItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 88,
    overscan: 12,
  });

  // Confidence counts summary
  const counts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    let empty = 0;
    for (const s of displaySegments) {
      if (s.confidence === 'high') high++;
      else if (s.confidence === 'medium') medium++;
      else if (s.confidence === 'low') low++;

      if (!s.en.trim() || !s.fa.trim()) empty++;
    }
    return { total: displaySegments.length, high, medium, low, empty };
  }, [displaySegments]);

  const handleCellBlur = (segmentId: string, side: LanguageSide) => {
    if (!editingCell || editingCell.id !== segmentId || editingCell.side !== side) return;
    const next = displaySegments.map((s) => {
      if (s.id === segmentId) {
        return {
          ...s,
          [side]: editingText,
        };
      }
      return s;
    });
    commitSegments(next);
    setEditingCell(null);
  };

  const handleConfidenceChange = (segmentId: string, conf: ConfidenceLevel) => {
    const next = displaySegments.map((s) => (s.id === segmentId ? { ...s, confidence: conf } : s));
    commitSegments(next);
  };

  const handleMerge = (origIndex: number, mode: MergeMode) => {
    if (view === 'all' && displaySegments[origIndex]?.chapterId !== displaySegments[origIndex + 1]?.chapterId) return;
    const next = mergeRowDown(displaySegments, origIndex, mode);
    commitSegments(next);
  };

  const handleSplit = (origIndex: number, side: LanguageSide | 'both') => {
    const next = splitRow(displaySegments, origIndex, side);
    if (view === 'all' && next[origIndex + 1]) {
      next[origIndex + 1] = {
        ...next[origIndex + 1],
        chapterId: displaySegments[origIndex]?.chapterId,
        chapterTitle: displaySegments[origIndex]?.chapterTitle,
      };
    }
    commitSegments(next);
    setSplitMenuIndex(null);
  };

  const handleShift = (origIndex: number, side: LanguageSide, direction: ShiftDirection) => {
    const target = displaySegments[origIndex + (direction === 'up' ? -1 : 1)];
    if (view === 'all' && displaySegments[origIndex]?.chapterId !== target?.chapterId) return;
    const next = shiftCell(displaySegments, origIndex, side, direction);
    if (view === 'all') {
      const oldIds = new Set(displaySegments.map((segment) => segment.id));
      const chapterId = displaySegments[origIndex]?.chapterId;
      const chapterTitle = displaySegments[origIndex]?.chapterTitle;
      for (let index = 0; index < next.length; index++) {
        if (!oldIds.has(next[index].id)) {
          next[index] = { ...next[index], chapterId, chapterTitle };
        }
      }
    }
    commitSegments(next);
  };

  const handleDelete = (origIndex: number) => {
    const next = deleteRow(displaySegments, origIndex);
    commitSegments(next);
  };

  const handleAddEmpty = (origIndex: number) => {
    const next = insertEmptyRowAfter(displaySegments, origIndex);
    if (view === 'all' && next[origIndex + 1]) {
      next[origIndex + 1] = {
        ...next[origIndex + 1],
        chapterId: displaySegments[origIndex]?.chapterId,
        chapterTitle: displaySegments[origIndex]?.chapterTitle,
      };
    }
    commitSegments(next);
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-110px)] max-w-[1700px] flex-col p-3 sm:p-5">
      {chapterTitle && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold">{chapterTitle}</h2>
            <p className="truncate text-[11px] text-slate-500">
              {enFileName || 'English file not uploaded'} · {faFileName || 'Persian file not uploaded'}
            </p>
          </div>
          {onToggleProofread && (
            <button
              type="button"
              onClick={onToggleProofread}
              className={`rounded-xl px-3 py-2 text-xs font-semibold ${
                isProofread
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {isProofread ? 'Proofread ✓' : 'Mark as Proofread ✓'}
            </button>
          )}
        </div>
      )}
      {/* Top Filter & Toolbar */}
      <div className="mb-4 shrink-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              3. Interactive Proofreading Workspace
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Virtualised side-by-side editor. Click text to edit, shift individual cells up/down to fix drift, merge or split rows.
            </p>
          </div>

          <button
            type="button"
            onClick={onProceedToExport}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
          >
            Proceed to Export ({counts.total} aligned segments)
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          {combinedSegments && (
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setView('chapter')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${view === 'chapter' ? 'bg-white shadow-sm dark:bg-slate-700' : 'text-slate-500'}`}
              >
                Current Chapter
              </button>
              <button
                type="button"
                onClick={() => setView('all')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${view === 'all' ? 'bg-white shadow-sm dark:bg-slate-700' : 'text-slate-500'}`}
              >
                All Chapters (Combined)
              </button>
            </div>
          )}
          {/* Search */}
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search English or Persian text…"
              className="w-full rounded-xl border border-slate-300 bg-white py-1.5 pr-3 pl-9 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {/* Confidence Filter */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <span className="mr-1 text-slate-500 dark:text-slate-400">Filter:</span>

            <button
              type="button"
              onClick={() => setConfidenceFilter('all')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                confidenceFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              All ({counts.total})
            </button>

            <button
              type="button"
              onClick={() => setConfidenceFilter('low_or_empty')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                confidenceFilter === 'low_or_empty'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-200'
              }`}
            >
              Needs Review ({counts.low + counts.empty})
            </button>

            <button
              type="button"
              onClick={() => setConfidenceFilter('high')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                confidenceFilter === 'high'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300'
              }`}
            >
              High ({counts.high})
            </button>

            <button
              type="button"
              onClick={() => setConfidenceFilter('medium')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                confidenceFilter === 'medium'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300'
              }`}
            >
              Medium ({counts.medium})
            </button>

            <button
              type="button"
              onClick={() => setConfidenceFilter('low')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                confidenceFilter === 'low'
                  ? 'bg-rose-600 text-white'
                  : 'bg-rose-50 text-rose-800 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300'
              }`}
            >
              Low ({counts.low})
            </button>
          </div>
        </div>
      </div>

      {/* Table Container */}
      <div className="flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
        {/* Table Header */}
        <div className="grid grid-cols-[55px_1fr_1fr_110px_130px] items-center border-b border-slate-200 bg-slate-100/90 px-4 py-2.5 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-800/80 dark:text-slate-300">
          <div className="text-center">#</div>
          <div>English (LTR, Inter)</div>
          <div dir="rtl" className="font-persian text-right">
            فارسی (RTL, Vazirmatn)
          </div>
          <div className="text-center">Confidence</div>
          <div className="text-right">Actions</div>
        </div>

        {/* Virtualized Body */}
        <div ref={parentRef} className="h-[calc(100%-41px)] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          {filteredItems.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500 dark:text-slate-400">
              No aligned segments match the selected filter or search query.
            </div>
          ) : (
            <div
              className="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const item = filteredItems[virtualRow.index];
                const seg = item.segment;
                const origIndex = item.originalIndex;

                const isEnEditing = editingCell?.id === seg.id && editingCell?.side === 'en';
                const isFaEditing = editingCell?.id === seg.id && editingCell?.side === 'fa';

                return (
                  <div
                    key={seg.id}
                    className="absolute top-0 left-0 grid w-full grid-cols-[55px_1fr_1fr_110px_130px] items-start gap-3 px-4 py-3 text-xs transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    style={{
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    {/* Row Index */}
                    <div className="pt-1.5 text-center font-mono font-medium text-slate-400 dark:text-slate-500">
                      {origIndex + 1}
                      {view === 'all' && seg.chapterTitle && (
                        <span
                          className="mt-1 block max-w-14 truncate rounded bg-indigo-50 px-1 py-0.5 text-[8px] text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                          title={seg.chapterTitle}
                        >
                          {seg.chapterTitle}
                        </span>
                      )}
                    </div>

                    {/* English Cell */}
                    <div className="relative min-w-0">
                      <div className="absolute top-0 right-0 -mt-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100 hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          title="Shift EN cell up"
                          onClick={() => handleShift(origIndex, 'en', 'up')}
                          className="rounded bg-slate-200 p-0.5 text-slate-600 hover:bg-indigo-600 hover:text-white dark:bg-slate-700 dark:text-slate-300"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Shift EN cell down"
                          onClick={() => handleShift(origIndex, 'en', 'down')}
                          className="rounded bg-slate-200 p-0.5 text-slate-600 hover:bg-indigo-600 hover:text-white dark:bg-slate-700 dark:text-slate-300"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>

                      {isEnEditing ? (
                        <textarea
                          autoFocus
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onBlur={() => handleCellBlur(seg.id, 'en')}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-full rounded-lg border border-indigo-500 bg-white p-2 font-sans text-xs text-slate-900 leading-relaxed outline-none dark:bg-slate-950 dark:text-slate-100"
                          rows={Math.max(2, Math.ceil(editingText.length / 50))}
                        />
                      ) : (
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setEditingCell({ id: seg.id, side: 'en' });
                            setEditingText(seg.en);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              setEditingCell({ id: seg.id, side: 'en' });
                              setEditingText(seg.en);
                            }
                          }}
                          className={`min-h-[40px] cursor-text rounded-lg border border-transparent p-2 leading-relaxed transition hover:border-slate-300 hover:bg-white dark:hover:border-slate-700 dark:hover:bg-slate-950 ${
                            !seg.en.trim()
                              ? 'italic text-rose-400 dark:text-rose-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {seg.en || '[Empty English segment]'}
                        </div>
                      )}
                    </div>

                    {/* Persian Cell */}
                    <div className="relative min-w-0" dir="rtl">
                      <div className="absolute top-0 left-0 -mt-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100 hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          title="Shift FA cell up"
                          onClick={() => handleShift(origIndex, 'fa', 'up')}
                          className="rounded bg-slate-200 p-0.5 text-slate-600 hover:bg-indigo-600 hover:text-white dark:bg-slate-700 dark:text-slate-300"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Shift FA cell down"
                          onClick={() => handleShift(origIndex, 'fa', 'down')}
                          className="rounded bg-slate-200 p-0.5 text-slate-600 hover:bg-indigo-600 hover:text-white dark:bg-slate-700 dark:text-slate-300"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>

                      {isFaEditing ? (
                        <textarea
                          autoFocus
                          dir="rtl"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onBlur={() => handleCellBlur(seg.id, 'fa')}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="font-persian w-full rounded-lg border border-indigo-500 bg-white p-2 text-xs text-slate-900 leading-relaxed outline-none dark:bg-slate-950 dark:text-slate-100"
                          rows={Math.max(2, Math.ceil(editingText.length / 50))}
                        />
                      ) : (
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setEditingCell({ id: seg.id, side: 'fa' });
                            setEditingText(seg.fa);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              setEditingCell({ id: seg.id, side: 'fa' });
                              setEditingText(seg.fa);
                            }
                          }}
                          className={`font-persian min-h-[40px] cursor-text rounded-lg border border-transparent p-2 leading-relaxed transition hover:border-slate-300 hover:bg-white dark:hover:border-slate-700 dark:hover:bg-slate-950 ${
                            !seg.fa.trim()
                              ? 'italic text-rose-400 dark:text-rose-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {seg.fa || '[خالی]'}
                        </div>
                      )}
                    </div>

                    {/* Confidence Selector */}
                    <div className="pt-1.5 text-center">
                      <select
                        value={seg.confidence}
                        onChange={(e) =>
                          handleConfidenceChange(seg.id, e.target.value as ConfidenceLevel)
                        }
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold border outline-none ${
                          seg.confidence === 'high'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : seg.confidence === 'medium'
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                            : 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        <option value="high">high</option>
                        <option value="medium">medium</option>
                        <option value="low">low</option>
                      </select>
                      {seg.note && (
                        <p className="mt-1 text-[10px] text-slate-400 truncate max-w-[100px]" title={seg.note}>
                          {seg.note}
                        </p>
                      )}
                    </div>

                    {/* Row Actions */}
                    <div className="flex items-center justify-end gap-1 pt-1.5">
                      {/* Merge Down */}
                      {origIndex < displaySegments.length - 1 &&
                        !(view === 'all' && seg.chapterId !== displaySegments[origIndex + 1]?.chapterId) && (
                        <button
                          type="button"
                          title="Merge with row below (Both EN & FA)"
                          onClick={() => handleMerge(origIndex, 'both')}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800 dark:hover:text-indigo-400"
                        >
                          <GitMerge className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {/* Split Menu */}
                      <div className="relative">
                        <button
                          type="button"
                          title="Split row"
                          onClick={() =>
                            setSplitMenuIndex(splitMenuIndex === origIndex ? null : origIndex)
                          }
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800 dark:hover:text-indigo-400"
                        >
                          <Scissors className="h-3.5 w-3.5" />
                        </button>

                        {splitMenuIndex === origIndex && (
                          <div className="absolute right-0 z-20 mt-1 w-32 rounded-xl border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-800 dark:bg-slate-900">
                            <button
                              type="button"
                              onClick={() => handleSplit(origIndex, 'both')}
                              className="w-full rounded-lg px-2 py-1 text-left text-[11px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Split Both
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSplit(origIndex, 'en')}
                              className="w-full rounded-lg px-2 py-1 text-left text-[11px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Split EN only
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSplit(origIndex, 'fa')}
                              className="w-full rounded-lg px-2 py-1 text-left text-[11px] text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              Split FA only
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Add Empty Below */}
                      <button
                        type="button"
                        title="Add empty row below"
                        onClick={() => handleAddEmpty(origIndex)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-emerald-600 dark:hover:bg-slate-800 dark:hover:text-emerald-400"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>

                      {/* Delete */}
                      <button
                        type="button"
                        title="Delete row"
                        onClick={() => handleDelete(origIndex)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
