import type { NormalizationStats, TextWarning } from '../types/corpus';

const ARABIC_YA = /\u064A|\u0649/g; // ي, ى -> ی
const ARABIC_KAF = /\u0643/g; // ك -> ک
const PRESENTATION_FORMS = /[\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const ZWNJ = /\u200C/g;

// Standalone page numbers: "12", "- 12 -", "[12]", "۱۲", "صفحه ۱۲", "Page 12", "p. 12"
const PAGE_NUMBER_LINE_RE =
  /^\s*[-–—[\]()]*\s*(?:(?:page|p\.?|pg\.?|صفحه|ص\.?)\s*)?[0-9۰-۹٠-٩]{1,5}\s*[-–—[\]()]*\s*$/i;

// Common reversed Persian words produced when RTL PDF glyphs are extracted in LTR visual order
const REVERSED_FA_WORDS_RE =
  /(?:^|\s)(?:تسا|یم|رد|زا|هب|نیا|نآ|دش|دوب|یارب|نآ|دهاوخ|دوش|تسین|دنک|میشاب)(?=\s|$)/g;
const NORMAL_FA_WORDS_RE =
  /(?:^|\s)(?:است|می|در|از|به|این|آن|شد|بود|برای|خواهد|شود|نیست|کند|باشیم)(?=\s|$)/g;

export interface NormalizationResult {
  normalizedText: string;
  stats: NormalizationStats;
  warnings: TextWarning[];
}

function emptyStats(): NormalizationStats {
  return {
    arabicYaReplaced: 0,
    arabicKafReplaced: 0,
    presentationFormsNormalized: 0,
    pageNumbersRemoved: 0,
    runningHeadersRemoved: 0,
    hyphenationsFixed: 0,
    zwnjPreserved: 0,
  };
}

/**
 * Strips repeated short running headers/footers.
 * If form-feed (\f) page markers exist, looks at first/last non-empty lines of each page.
 * Also strips standalone short lines repeated >= 4 times across the whole text.
 */
function stripRunningHeadersAndPageNumbers(
  text: string,
  stats: NormalizationStats
): string {
  const hasPageBreaks = text.includes('\f');

  if (hasPageBreaks) {
    const pages = text.split('\f');
    const edgeLineCounts = new Map<string, number>();

    const pageLines = pages.map((page) =>
      page
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
    );

    for (const lines of pageLines) {
      if (lines.length === 0) continue;
      const candidates = new Set<string>();
      if (lines[0] && lines[0].length <= 90) candidates.add(lines[0]);
      if (lines.length > 1 && lines[lines.length - 1].length <= 90) {
        candidates.add(lines[lines.length - 1]);
      }
      for (const c of candidates) {
        if (!PAGE_NUMBER_LINE_RE.test(c)) {
          edgeLineCounts.set(c, (edgeLineCounts.get(c) ?? 0) + 1);
        }
      }
    }

    const minRepeat = Math.max(3, Math.floor(pages.length * 0.25));
    const repeatedHeaders = new Set<string>();
    for (const [line, count] of edgeLineCounts.entries()) {
      if (count >= minRepeat) {
        repeatedHeaders.add(line);
      }
    }

    const cleanedPages = pages.map((page) => {
      const lines = page.split('\n');
      const kept: string[] = [];
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed && PAGE_NUMBER_LINE_RE.test(trimmed)) {
          stats.pageNumbersRemoved++;
          continue;
        }
        if (trimmed && repeatedHeaders.has(trimmed)) {
          stats.runningHeadersRemoved++;
          continue;
        }
        kept.push(lines[i]);
      }
      return kept.join('\n');
    });

    return cleanedPages.join('\n\n');
  }

  // Fallback for texts without explicit \f markers (e.g. .txt or pasted books)
  const lines = text.split('\n');
  const shortLineCounts = new Map<string, number>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      trimmed.length >= 3 &&
      trimmed.length <= 70 &&
      !PAGE_NUMBER_LINE_RE.test(trimmed) &&
      !/[.!؟?]$/.test(trimmed)
    ) {
      shortLineCounts.set(trimmed, (shortLineCounts.get(trimmed) ?? 0) + 1);
    }
  }

  const repeatedShort = new Set<string>();
  for (const [line, count] of shortLineCounts.entries()) {
    if (count >= 4) {
      repeatedShort.add(line);
    }
  }

  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && PAGE_NUMBER_LINE_RE.test(trimmed)) {
      stats.pageNumbersRemoved++;
      continue;
    }
    if (trimmed && repeatedShort.has(trimmed)) {
      stats.runningHeadersRemoved++;
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

export function detectPersianTextIssues(rawText: string, normalizedText: string): TextWarning[] {
  const warnings: TextWarning[] = [];
  const sample = normalizedText.trim();
  if (!sample) return warnings;

  // 1. Replacement characters (\uFFFD) indicating broken PDF ToUnicode CMap
  const replacementMatches = rawText.match(/\uFFFD/g);
  const replacementCount = replacementMatches ? replacementMatches.length : 0;
  if (replacementCount > 5 && replacementCount / Math.max(1, rawText.length) > 0.003) {
    warnings.push({
      id: 'garbled-unicode',
      severity: 'error',
      title: 'Garbled characters detected in Persian text',
      detail: `Found ${replacementCount} replacement characters (). This PDF likely uses non-standard font encoding without a valid Unicode map.`,
    });
  }

  // 2. High ratio of Arabic/Persian letters vs Latin/other
  const persianLetters = (sample.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latinLetters = (sample.match(/[A-Za-z]/g) ?? []).length;
  if (persianLetters < 20 && latinLetters > 50) {
    warnings.push({
      id: 'not-persian',
      severity: 'error',
      title: 'Very little Persian script detected',
      detail:
        'The uploaded Persian document contains mostly non-Persian characters. Please verify you uploaded the Persian book here (or that the PDF is not a scanned image without selectable text).',
    });
    return warnings;
  }

  // 3. Reversed RTL text detection (visual-order PDF extraction)
  const reversedMatches = (sample.match(REVERSED_FA_WORDS_RE) ?? []).length;
  const normalMatches = (sample.match(NORMAL_FA_WORDS_RE) ?? []).length;

  // Also check for isolated single Persian letters separated by spaces (broken shaping/ligature extraction)
  const tokens = sample.split(/\s+/).filter(Boolean);
  const singleCharTokens = tokens.filter((t) => /^[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06A9\u06CC]$/.test(t)).length;
  const singleCharRatio = tokens.length > 20 ? singleCharTokens / tokens.length : 0;

  if (reversedMatches >= 3 && reversedMatches > normalMatches * 1.2) {
    warnings.push({
      id: 'reversed-rtl',
      severity: 'error',
      title: 'Extracted Persian text appears reversed (visual RTL order)',
      detail:
        'Common Persian words appear backwards (e.g. "تسا" instead of "است"). Consider exporting an EPUB/TXT version or repairing the PDF text layer before aligning.',
    });
  } else if (singleCharRatio > 0.25) {
    warnings.push({
      id: 'fragmented-letters',
      severity: 'warning',
      title: 'Fragmented Persian characters detected',
      detail:
        'Many isolated single Persian letters were found between spaces. The source PDF may have broken glyph spacing.',
    });
  }

  // 4. Heavy presentation forms in raw PDF text (often indicates legacy encoding, though we normalize them)
  const presentationCount = (rawText.match(PRESENTATION_FORMS) ?? []).length;
  if (presentationCount > 30 && presentationCount / Math.max(1, rawText.length) > 0.05) {
    warnings.push({
      id: 'presentation-forms',
      severity: 'warning',
      title: 'Legacy Arabic presentation forms normalized',
      detail: `Normalized ${presentationCount.toLocaleString()} presentation-form glyphs to standard Persian Unicode. Spot-check a few lines in the preview or proofreading table for word order.`,
    });
  }

  return warnings;
}

export function normalizePersianText(rawText: string): NormalizationResult {
  const stats = emptyStats();
  let text = rawText.replace(/\r\n?/g, '\n');

  // Remove soft hyphens and zero-width spaces (keep ZWNJ \u200C!)
  text = text.replace(/\u00AD/g, '').replace(/[\u200B\uFEFF]/g, '');

  // Fix broken hyphenation / tatweel line-breaks
  const hyphenMatches = text.match(/([\u0600-\u06FF])[-‐\u0640]\s*\n\s*([\u0600-\u06FF])/g);
  if (hyphenMatches) {
    stats.hyphenationsFixed += hyphenMatches.length;
    text = text.replace(/([\u0600-\u06FF])[-‐\u0640]\s*\n\s*([\u0600-\u06FF])/g, '$1$2');
  }

  // Strip page numbers & running headers before final whitespace cleanup
  text = stripRunningHeadersAndPageNumbers(text, stats);

  // Normalize Arabic presentation forms to standard Unicode while preserving ZWNJ
  const presMatches = text.match(PRESENTATION_FORMS);
  if (presMatches) {
    stats.presentationFormsNormalized = presMatches.length;
    text = text.replace(PRESENTATION_FORMS, (ch) => ch.normalize('NFKC'));
  }

  // Convert Arabic Ya/Kaf to Persian ی / ک
  const yaMatches = text.match(ARABIC_YA);
  if (yaMatches) {
    stats.arabicYaReplaced = yaMatches.length;
    text = text.replace(ARABIC_YA, 'ی');
  }

  const kafMatches = text.match(ARABIC_KAF);
  if (kafMatches) {
    stats.arabicKafReplaced = kafMatches.length;
    text = text.replace(ARABIC_KAF, 'ک');
  }

  // Normalize whitespace while preserving ZWNJ (\u200C)
  text = text
    // Replace non-breaking spaces, tabs, and exotic spaces (except ZWNJ \u200C) with standard space
    .replace(/[\t\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    // Collapse consecutive ZWNJs to a single ZWNJ
    .replace(/\u200C{2,}/g, '\u200C')
    // Remove ZWNJ adjacent to whitespace or line boundaries
    .replace(/ +\u200C/g, ' ')
    .replace(/\u200C +/g, ' ')
    .replace(/^\u200C+|\u200C+$/gm, '')
    // Collapse multiple spaces on a line
    .replace(/ {2,}/g, ' ')
    // Trim each line
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    // Collapse 3+ newlines to double newline (paragraph break)
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const zwnjMatches = text.match(ZWNJ);
  stats.zwnjPreserved = zwnjMatches ? zwnjMatches.length : 0;

  const warnings = detectPersianTextIssues(rawText, text);

  return { normalizedText: text, stats, warnings };
}

export function normalizeEnglishText(rawText: string): NormalizationResult {
  const stats = emptyStats();
  let text = rawText.replace(/\r\n?/g, '\n');

  // Remove soft hyphens & BOM
  text = text.replace(/\u00AD/g, '').replace(/[\u200B\uFEFF]/g, '');

  // Fix broken English hyphenation across line breaks (e.g. "trans-\nlation" -> "translation")
  const hyphenMatches = text.match(/([A-Za-z])-\s*\n\s*([a-z])/g);
  if (hyphenMatches) {
    stats.hyphenationsFixed += hyphenMatches.length;
    text = text.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2');
  }

  text = stripRunningHeadersAndPageNumbers(text, stats);

  text = text
    .replace(/[\t\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const warnings: TextWarning[] = [];
  if (text.length > 0 && text.split(/\s+/).length < 5) {
    warnings.push({
      id: 'en-too-short',
      severity: 'warning',
      title: 'Very little English text extracted',
      detail: 'If this is a scanned PDF without embedded text, text extraction will be incomplete.',
    });
  }

  return { normalizedText: text, stats, warnings };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}
