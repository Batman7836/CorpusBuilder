import { normalizeFolioText } from './language';
import { detectPageNumbers } from './detection';
import type { DetectedChapter, FolioLanguage, FolioPage } from './types';

const PERSIAN_ORDINAL_UNITS = ['یکم', 'دوم', 'سوم', 'چهارم', 'پنجم', 'ششم', 'هفتم', 'هشتم', 'نهم'];
const PERSIAN_ORDINAL_TENS = [
  { cardinal: 'بیست', ordinal: 'بیستم' },
  { cardinal: 'سی', ordinal: 'سی‌ام' },
  { cardinal: 'چهل', ordinal: 'چهلم' },
  { cardinal: 'پنجاه', ordinal: 'پنجاهم' },
  { cardinal: 'شصت', ordinal: 'شصتم' },
  { cardinal: 'هفتاد', ordinal: 'هفتادم' },
  { cardinal: 'هشتاد', ordinal: 'هشتادم' },
  { cardinal: 'نود', ordinal: 'نودم' },
];
const PERSIAN_ORDINAL_VALUES = [
  ...[
    'اول', 'دوم', 'سوم', 'چهارم', 'پنجم', 'ششم', 'هفتم', 'هشتم', 'نهم', 'دهم',
    'یازدهم', 'دوازدهم', 'سیزدهم', 'چهاردهم', 'پانزدهم', 'شانزدهم', 'هفدهم',
    'هجدهم', 'نوزدهم',
  ].map((text, index) => ({ text, value: index + 1 })),
  { text: 'صدم', value: 100 },
  ...PERSIAN_ORDINAL_TENS.flatMap(({ cardinal, ordinal }, index) => [
    { text: ordinal, value: 20 + index * 10 },
    ...PERSIAN_ORDINAL_UNITS.flatMap((unit, unitIndex) => [
      { text: `${cardinal} و ${unit}`, value: 21 + index * 10 + unitIndex },
      { text: `${cardinal}\u200Cو${unit}`, value: 21 + index * 10 + unitIndex },
    ]),
  ]),
];
const PERSIAN_ORDINALS = [...PERSIAN_ORDINAL_VALUES]
  .sort((left, right) => right.text.length - left.text.length)
  .map(({ text }) => text)
  .join('|');

const BACK_MATTER = /^(?:(?:notes?|endnotes?|appendi(?:x|ces))(?=\s|$)|یادداشت(?:‌| )?ها(?=\s|$)|پانویس(?:‌| )?ها(?=\s|$)|کتابنامه(?=\s|$)|منابع(?=\s|$)|نمایه(?=\s|$)|واژه‌نامه(?=\s|$))/i;
const BOOK_DIVIDER = /^(?:(?:book\s+(?:[ivxlcdm]+|\d+)|chronological\s+table)(?=\s|$)|کتاب\s+(?:اول|دوم|سوم|[۰-۹٠-٩]+)(?=\s|$)|جدول\s+تاریخی(?=\s|$)|گاهشمار(?=\s|$))/i;

function isChapterHeader(line: string, language: FolioLanguage, pattern: RegExp): boolean {
  const normalized = normalizeFolioText(line).trim();
  if (pattern.test(normalized)) return true;
  if (language === 'fa') {
    return new RegExp(
      `^(?:فصل|بخش|گفتار|باب)\\s+(?:(?:${PERSIAN_ORDINALS})|[0-9۰-۹٠-٩]+)(?:\\s*[:：.\\-–—].*)?$`,
      'i'
    ).test(normalized);
  }
  return /^(?:chapter)\s+(?:(?:[ivxlcdm]+)|(?:\d+))(?:\s*[:：.\\-–—].*)?$/i.test(normalized);
}

function chapterNumber(line: string, language: FolioLanguage, fallback: number): number {
  const numeral = line.match(/(?:chapter|فصل|بخش|گفتار|باب)\s+([0-9۰-۹٠-٩]+|[IVXLCDM]+)/i)?.[1];
  if (numeral && /^[0-9۰-۹٠-٩]+$/.test(numeral)) {
    const western = [...numeral].map((digit) => {
      if (digit >= '۰' && digit <= '۹') return String(digit.charCodeAt(0) - '۰'.charCodeAt(0));
      if (digit >= '٠' && digit <= '٩') return String(digit.charCodeAt(0) - '٠'.charCodeAt(0));
      return digit;
    }).join('');
    return Number(western);
  }
  if (numeral && /^[IVXLCDM]+$/i.test(numeral)) {
    const values: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    const roman = numeral.toUpperCase();
    return [...roman].reduce((total, char, index) => {
      const current = values[char];
      return total + (values[roman[index + 1]] > current ? -current : current);
    }, 0);
  }
  if (language === 'fa') {
    const ordinal = normalizeFolioText(line);
    const known = [...PERSIAN_ORDINAL_VALUES]
      .sort((left, right) => right.text.length - left.text.length)
      .find(({ text }) => ordinal.includes(text));
    if (known) return known.value;
  }
  return fallback;
}

function isLikelyTitle(line: string): boolean {
  const cleaned = line.trim();
  return cleaned.length > 1 && cleaned.length <= 110 && !/[.!؟?]$/.test(cleaned);
}

export function detectChapters(
  pages: FolioPage[],
  language: FolioLanguage,
  patternSource = ''
): DetectedChapter[] {
  let customPattern: RegExp | null = null;
  if (patternSource.trim()) {
    try {
      customPattern = new RegExp(patternSource, 'i');
    } catch {
      customPattern = null;
    }
  }
  const pattern = customPattern ?? /$a/;
  const candidates: Array<{ page: number; line: number; header: string; title: string }> = [];
  let stopBeforePage = pages.length + 1;
  let stopAt: { page: number; line: number } | null = null;

  for (const page of pages) {
    const lines = page.text.split('\n').map((line) => line.trim()).filter(Boolean);
    for (let index = 0; index < lines.length; index++) {
      if (BACK_MATTER.test(lines[index])) {
        stopBeforePage = Math.min(stopBeforePage, page.pageNumber);
        stopAt = { page: page.pageNumber, line: index };
        break;
      }
      if (BOOK_DIVIDER.test(lines[index])) {
        stopBeforePage = Math.min(stopBeforePage, page.pageNumber);
        stopAt = { page: page.pageNumber, line: index };
        break;
      }
      if (!isChapterHeader(lines[index], language, pattern)) continue;

      const above = lines[index - 1];
      const below = lines[index + 1];
      let title = '';
      if (above && isLikelyTitle(above) && above.length < 90) title = above;
      else if (below && isLikelyTitle(below)) title = below;
      else title = below ?? '';
      candidates.push({ page: page.pageNumber, line: index, header: lines[index], title });
    }
  }

  const inRange = candidates.filter((candidate) => candidate.page < stopBeforePage);
  return inRange.map((candidate, index) => {
    const next = inRange[index + 1];
    const stopPageEnd = stopAt
      ? stopAt.page - (stopAt.line === 0 && stopAt.page > candidate.page ? 1 : 0)
      : pages.length;
    const endPage = Math.min(
      next ? next.page - (next.page > candidate.page ? 1 : 0) : stopPageEnd,
      pages.length
    );
    const startLine = candidate.line;
    return {
      id: `chapter-${candidate.page}-${candidate.line}-${index + 1}`,
      number: chapterNumber(candidate.header, language, index + 1),
      title: candidate.title || `Chapter ${index + 1}`,
      startPage: candidate.page,
      endPage: Math.max(candidate.page, endPage),
      startLine,
      endLine: next?.page === candidate.page
        ? next.line
        : !next && stopAt?.page === endPage
          ? stopAt.line
          : null,
      selected: true,
    };
  });
}

export function extractChapterText(
  chapter: DetectedChapter,
  pages: FolioPage[],
  decisions: Array<{ kind: string; cutLine: number | null }>,
  stripPageNumbers = true
): string {
  const sections: string[] = [];
  for (let pageNumber = chapter.startPage; pageNumber <= chapter.endPage; pageNumber++) {
    const page = pages[pageNumber - 1];
    if (!page) continue;
    const decision = decisions[pageNumber - 1];
    if (decision?.kind === 'dropped') continue;
    const firstLine = pageNumber === chapter.startPage && !chapter.manual ? chapter.startLine + 1 : 0;
    const lastLine = pageNumber === chapter.endPage && chapter.endLine !== null ? chapter.endLine : page.lines.length;
    const pageNumbers = stripPageNumbers ? detectPageNumbers(page.lines) : new Set<number>();
    const pageLines = page.lines
      .map((line, index) => ({ line, index }))
      .filter(({ line, index }) =>
        index >= firstLine &&
        index < lastLine &&
        !pageNumbers.has(index) &&
        !(pageNumber === chapter.startPage && index === chapter.startLine + 1 && line.text.trim() === chapter.title.trim()) &&
        (decision?.kind !== 'partial' || decision.cutLine === null || line.top < decision.cutLine)
      )
      .map(({ line }) => line.text)
      .filter(Boolean);
    sections.push(pageLines.join('\n'));
  }
  return sections.join('\n\n').replace(/^\s+|\s+$/g, '').replace(/\n{3,}/g, '\n\n');
}
