import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';

export type FolioLanguage = 'en' | 'fa';
export type TextDirection = 'ltr' | 'rtl';
export type PageOverride = 'auto' | 'keep' | 'partial' | 'drop';
export type PageDecisionKind = 'clean' | 'partial' | 'dropped';

export interface FolioLine {
  text: string;
  x0: number;
  x1: number;
  top: number;
  fontSize: number;
}

export interface FolioPage {
  pageNumber: number;
  width: number;
  height: number;
  lines: FolioLine[];
  text: string;
}

export interface PageDecision {
  kind: PageDecisionKind;
  cutLine: number | null;
  reason: string;
  poemPreserved: boolean;
}

export interface DetectedChapter {
  id: string;
  number: number;
  title: string;
  startPage: number;
  endPage: number;
  startLine: number;
  endLine: number | null;
  selected: boolean;
  manual?: boolean;
}

export interface FolioPdf {
  document: PDFDocumentProxy;
  loadingTask: PDFDocumentLoadingTask;
  bytes: Uint8Array;
  pages: FolioPage[];
  language: FolioLanguage;
  direction: TextDirection;
  bodyFontSize: number;
  bodyLeftMargin: number;
  bodyRightMargin: number;
  bodyLineWidth: number;
  pageBodyMargins: Array<{ left: number; right: number }>;
  horizontalRules: number[][];
  decisions: PageDecision[];
}

export interface FolioSettings {
  chapterPattern: string;
  bodyFontSize: number;
  footnoteDelta: number;
  stripFootnotes: boolean;
  stripPageNumbers: boolean;
}
