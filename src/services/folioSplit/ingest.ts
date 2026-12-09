import type { Chapter, SourceDocument } from '../../types/corpus';
import { normalizeEnglishText, normalizePersianText } from '../../utils/persian';
import type { DetectedChapter, FolioLanguage, TextDirection } from './types';

export interface FolioChapterText {
  chapter: DetectedChapter;
  text: string;
}

export function createFolioSourceDocument(
  text: string,
  sourceBookFileName: string,
  sourceFileSize: number,
  language: FolioLanguage,
  pageCount: number
): SourceDocument {
  const normalization = language === 'fa' ? normalizePersianText(text) : normalizeEnglishText(text);
  return {
    fileName: sourceBookFileName,
    fileType: 'pdf',
    fileSize: sourceFileSize,
    pageCount,
    rawText: text,
    normalizedText: normalization.normalizedText,
    wordCount: normalization.normalizedText.trim().split(/\s+/).filter(Boolean).length,
    charCount: normalization.normalizedText.length,
    warnings: normalization.warnings,
    stats: normalization.stats,
  };
}

export function addFolioTextToChapter(
  baseChapter: Chapter,
  chapter: DetectedChapter,
  text: string,
  sourceBookFileName: string,
  sourceFileSize: number,
  language: FolioLanguage,
  direction: TextDirection
): Chapter {
  const sourceDocument = createFolioSourceDocument(
    text,
    sourceBookFileName,
    sourceFileSize,
    language,
    chapter.endPage - chapter.startPage + 1
  );
  return {
    ...baseChapter,
    title: chapter.title || `Chapter ${chapter.number}`,
    enFileName: language === 'en' ? sourceBookFileName : baseChapter.enFileName,
    faFileName: language === 'fa' ? sourceBookFileName : baseChapter.faFileName,
    enDoc: language === 'en' ? sourceDocument : baseChapter.enDoc ?? null,
    faDoc: language === 'fa' ? sourceDocument : baseChapter.faDoc ?? null,
    sourceBookFileName,
    sourceLanguage: language,
    textDirection: direction,
    sourceChapterNumber: chapter.number,
    status: 'draft',
    segments: [],
    chunks: [],
    activeStep: 'upload',
    updatedAt: Date.now(),
  };
}
