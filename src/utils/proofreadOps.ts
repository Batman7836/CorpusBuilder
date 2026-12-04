import type {
  AlignedSegment,
  ConfidenceFilter,
  LanguageSide,
  MergeMode,
  ShiftDirection,
} from '../types/corpus';

export function createSegmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `seg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function joinParts(a: string, b: string): string {
  const left = a.trim();
  const right = b.trim();
  if (!left) return right;
  if (!right) return left;
  return `${left} ${right}`;
}

/**
 * Merges the row at `index` with `index + 1` in the full segment array.
 * Supports merging Both, EN only, or FA only.
 * When merging only one side (e.g. EN only), the other side of row `index + 1`
 * shifts up cleanly if row `index + 1` becomes empty on both sides, or stays aligned
 * by leaving the non-merged side of `index + 1` intact?
 * Wait: in parallel corpus proofreading, "Merge Down (EN only)" typically pulls the next row's
 * EN into the current row's EN and leaves row `index+1` with empty EN (or deletes `index+1` if both EN and FA are now empty).
 */
export function mergeRowDown(
  segments: AlignedSegment[],
  index: number,
  mode: MergeMode
): AlignedSegment[] {
  if (index < 0 || index >= segments.length - 1) return segments;

  const next = [...segments];
  const current = { ...next[index] };
  const following = { ...next[index + 1] };

  if (mode === 'both') {
    current.en = joinParts(current.en, following.en);
    current.fa = joinParts(current.fa, following.fa);
    next.splice(index, 2, current);
    return next;
  }

  if (mode === 'en') {
    current.en = joinParts(current.en, following.en);
    following.en = '';
  } else if (mode === 'fa') {
    current.fa = joinParts(current.fa, following.fa);
    following.fa = '';
  }

  next[index] = current;
  if (!following.en.trim() && !following.fa.trim()) {
    next.splice(index + 1, 1);
  } else {
    next[index + 1] = following;
  }
  return next;
}

/**
 * Splits a row at the given cursor offset or at the first newline / sentence boundary.
 * Can split a single language side or both sides if both contain a newline.
 */
export function splitRow(
  segments: AlignedSegment[],
  index: number,
  side: LanguageSide | 'both',
  cursorOffset?: number
): AlignedSegment[] {
  if (index < 0 || index >= segments.length) return segments;
  const target = segments[index];

  const splitString = (text: string, offset?: number): [string, string] => {
    if (typeof offset === 'number' && offset > 0 && offset < text.length) {
      return [text.slice(0, offset).trim(), text.slice(offset).trim()];
    }
    const newlineIdx = text.indexOf('\n');
    if (newlineIdx > 0 && newlineIdx < text.length - 1) {
      return [text.slice(0, newlineIdx).trim(), text.slice(newlineIdx + 1).trim()];
    }
    // Try splitting on internal sentence boundary
    const sentenceMatch = text.match(/[.!?؟؛]\s+/);
    if (sentenceMatch && sentenceMatch.index !== undefined) {
      const splitPoint = sentenceMatch.index + 1;
      if (splitPoint > 0 && splitPoint < text.length - 1) {
        return [text.slice(0, splitPoint).trim(), text.slice(splitPoint).trim()];
      }
    }
    // Fallback: split near midpoint at a word boundary
    const mid = Math.floor(text.length / 2);
    const spaceAfter = text.indexOf(' ', mid);
    const spaceBefore = text.lastIndexOf(' ', mid);
    const splitAt = spaceAfter !== -1 ? spaceAfter : spaceBefore;
    if (splitAt > 0 && splitAt < text.length - 1) {
      return [text.slice(0, splitAt).trim(), text.slice(splitAt + 1).trim()];
    }
    return [text, ''];
  };

  let topEn = target.en;
  let bottomEn = '';
  let topFa = target.fa;
  let bottomFa = '';

  if (side === 'en' || side === 'both') {
    [topEn, bottomEn] = splitString(target.en, side === 'en' ? cursorOffset : undefined);
  }
  if (side === 'fa' || side === 'both') {
    [topFa, bottomFa] = splitString(target.fa, side === 'fa' ? cursorOffset : undefined);
  }

  const firstRow: AlignedSegment = {
    ...target,
    en: topEn,
    fa: topFa,
    confidence: !topEn || !topFa ? 'low' : target.confidence,
  };

  const secondRow: AlignedSegment = {
    id: createSegmentId(),
    chunkIndex: target.chunkIndex,
    en: bottomEn,
    fa: bottomFa,
    confidence: !bottomEn || !bottomFa ? 'low' : target.confidence,
    note: target.note,
  };

  const next = [...segments];
  next.splice(index, 1, firstRow, secondRow);
  return next;
}

/**
 * Shifts ONLY one side (EN or FA) up or down by one row to fix alignment drift.
 * If the target adjacent cell already has text, swaps or merges? Wait:
 * If the adjacent cell is empty, move into it cleanly.
 * If shifting down at the last row, appends a new row for the overflow cell.
 * If shifting up at row 0, inserts a new row above.
 * If the destination cell is non-empty, swaps the two cells on that side so no text is ever lost!
 */
export function shiftCell(
  segments: AlignedSegment[],
  index: number,
  side: LanguageSide,
  direction: ShiftDirection
): AlignedSegment[] {
  if (index < 0 || index >= segments.length) return segments;
  const next = segments.map((s) => ({ ...s }));
  const currentVal = next[index][side];

  if (direction === 'up') {
    if (index === 0) {
      const newRow: AlignedSegment = {
        id: createSegmentId(),
        chunkIndex: next[0].chunkIndex,
        en: side === 'en' ? currentVal : '',
        fa: side === 'fa' ? currentVal : '',
        confidence: 'low',
      };
      next[0][side] = '';
      next.unshift(newRow);
      return next;
    }
    const targetVal = next[index - 1][side];
    next[index - 1][side] = currentVal;
    next[index][side] = targetVal;
    return next;
  }

  // direction === 'down'
  if (index === next.length - 1) {
    const newRow: AlignedSegment = {
      id: createSegmentId(),
      chunkIndex: next[index].chunkIndex,
      en: side === 'en' ? currentVal : '',
      fa: side === 'fa' ? currentVal : '',
      confidence: 'low',
    };
    next[index][side] = '';
    next.push(newRow);
    return next;
  }

  const targetVal = next[index + 1][side];
  next[index + 1][side] = currentVal;
  next[index][side] = targetVal;
  return next;
}

export function deleteRow(segments: AlignedSegment[], index: number): AlignedSegment[] {
  if (index < 0 || index >= segments.length) return segments;
  const next = [...segments];
  next.splice(index, 1);
  return next;
}

export function insertEmptyRowAfter(segments: AlignedSegment[], index: number): AlignedSegment[] {
  const chunkIndex = index >= 0 && index < segments.length ? segments[index].chunkIndex : 0;
  const emptyRow: AlignedSegment = {
    id: createSegmentId(),
    chunkIndex,
    en: '',
    fa: '',
    confidence: 'low',
  };
  const next = [...segments];
  const insertAt = Math.max(0, Math.min(segments.length, index + 1));
  next.splice(insertAt, 0, emptyRow);
  return next;
}

export function filterSegments(
  segments: AlignedSegment[],
  confidenceFilter: ConfidenceFilter,
  searchQuery: string
): Array<{ segment: AlignedSegment; originalIndex: number }> {
  const q = searchQuery.trim().toLowerCase();

  const results: Array<{ segment: AlignedSegment; originalIndex: number }> = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const isEmpty = !seg.en.trim() || !seg.fa.trim();

    if (confidenceFilter === 'low_or_empty' && seg.confidence !== 'low' && !isEmpty) continue;
    if (confidenceFilter === 'high' && seg.confidence !== 'high') continue;
    if (confidenceFilter === 'medium' && seg.confidence !== 'medium') continue;
    if (confidenceFilter === 'low' && seg.confidence !== 'low') continue;
    if (confidenceFilter === 'empty' && !isEmpty) continue;

    if (q) {
      const enMatch = seg.en.toLowerCase().includes(q);
      const faMatch = seg.fa.toLowerCase().includes(q);
      const noteMatch = (seg.note ?? '').toLowerCase().includes(q);
      if (!enMatch && !faMatch && !noteMatch) continue;
    }

    results.push({ segment: seg, originalIndex: i });
  }
  return results;
}
