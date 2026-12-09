import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFPageProxy } from 'pdfjs-dist';
import { detectChapters } from './chapters';
import { detectHorizontalRules, detectPageDecision } from './detection';
import { detectFolioLanguage, getTextDirection, reconstructLine } from './language';
import type { FolioLanguage, FolioLine, FolioPage, FolioPdf } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function groupTextItems(items: TextItem[], pageHeight: number): { spans: FolioLine[][]; rawText: string } {
  const rows: Array<{ y: number; spans: FolioLine[] }> = [];
  for (const item of items) {
    const x0 = item.transform[4];
    const y = item.transform[5];
    const fontSize = Math.hypot(item.transform[2], item.transform[3]) || item.height || 10;
    const line = {
      text: item.str,
      x0,
      x1: x0 + item.width,
      top: 0,
      fontSize,
    };
    const row = rows.find((candidate) => Math.abs(candidate.y - y) <= Math.max(2, fontSize * 0.28));
    if (row) row.spans.push(line);
    else rows.push({ y, spans: [line] });
  }
  rows.sort((a, b) => b.y - a.y);
  const spans = rows.map(({ y, spans: row }) => row.map((span) => ({ ...span, top: Math.max(0, pageHeight - y) })));
  const rawText = rows.map((row) => row.spans.map((span) => span.text).join(' ')).join('\n');
  return { spans, rawText };
}

async function extractPage(page: PDFPageProxy, language: FolioLanguage): Promise<FolioPage> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter((item): item is typeof item & TextItem =>
    'str' in item && typeof item.str === 'string' && Array.isArray(item.transform)
  );
  const { spans } = groupTextItems(items, viewport.height);
  const lines = spans
    .map((row) => {
      const bodySize = median(row.map((span) => span.fontSize));
      const baselineTop = median(row.filter((span) => span.fontSize >= bodySize * 0.9).map((span) => span.top));
      const textSpans = row.filter((span) => {
        const isSuperscriptCallout = /^[0-9۰-۹٠-٩⁰¹²³⁴⁵⁶⁷⁸⁹]{1,2}$/.test(span.text.trim()) &&
          span.fontSize < bodySize * 0.9 &&
          span.top < baselineTop - 0.5;
        return !isSuperscriptCallout;
      });
      const line = textSpans[0] ?? row[0];
      return {
        ...line,
        x0: Math.min(...textSpans.map((span) => span.x0)),
        x1: Math.max(...textSpans.map((span) => span.x1)),
        fontSize: median(textSpans.map((span) => span.fontSize)),
        text: reconstructLine(textSpans, language === 'fa' ? 'rtl' : 'ltr'),
      };
    })
    .filter((line) => line.text.length > 0);
  return {
    pageNumber: page.pageNumber,
    width: viewport.width,
    height: viewport.height,
    lines,
    text: lines.map((line) => line.text).join('\n'),
  };
}

function calibrate(pages: FolioPage[]): {
  bodyFontSize: number;
  bodyLeftMargin: number;
  bodyRightMargin: number;
  bodyLineWidth: number;
  pageBodyMargins: Array<{ left: number; right: number }>;
} {
  const fonts = pages.flatMap((page) => page.lines.map((line) => line.fontSize).filter((size) => size > 0));
  const frequency = new Map<number, number>();
  for (const size of fonts) {
    const bucket = Math.round(size * 2) / 2;
    frequency.set(bucket, (frequency.get(bucket) ?? 0) + 1);
  }
  const bodyFontSize = [...frequency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
  const pageBodyMargins = pages.map((page) => {
    const body = page.lines.filter((line) => line.fontSize >= bodyFontSize * 0.82);
    return {
      left: median(body.map((line) => line.x0)),
      right: median(body.map((line) => page.width - line.x1)),
    };
  });
  const bodyLeftMargin = median(pageBodyMargins.map((margin) => margin.left));
  const bodyRightMargin = median(pageBodyMargins.map((margin) => margin.right));
  return {
    bodyFontSize,
    bodyLeftMargin,
    bodyRightMargin,
    bodyLineWidth: median(pages.flatMap((page) => page.lines.filter((line) => line.fontSize >= bodyFontSize * 0.82).map((line) => line.x1 - line.x0))),
    pageBodyMargins,
  };
}

export async function inspectBookPdf(
  file: File,
  onProgress?: (current: number, total: number) => void,
  footnoteOptions: { footnoteDelta?: number; stripFootnotes?: boolean } = {}
): Promise<FolioPdf> {
  const input = await file.arrayBuffer();
  const bytes = new Uint8Array(input);
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice(), useSystemFonts: true });
  const document = await loadingTask.promise;
  const rawPages: Array<{ page: PDFPageProxy; text: string }> = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
    onProgress?.(pageNumber, document.numPages);
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const raw = content.items.filter((item): item is typeof item & TextItem =>
      'str' in item && typeof item.str === 'string' && Array.isArray(item.transform)
    ).map((item) => item.str).join(' ');
    rawPages.push({ page, text: raw });
  }
  const language = detectFolioLanguage(rawPages.map((page) => page.text).join(' '));
  const pages = await Promise.all(rawPages.map(({ page }) => extractPage(page, language)));
  const calibration = calibrate(pages);
  const horizontalRules = await Promise.all(rawPages.map(async ({ page }, index) => {
    const operatorList = await page.getOperatorList();
    return detectHorizontalRules(operatorList, pdfjsLib.OPS, pages[index].width);
  }));
  const decisions = pages.map((page, index) =>
    detectPageDecision(
      page,
      calibration.bodyFontSize,
      getTextDirection(language),
      horizontalRules[index],
      {
        footnoteDelta: footnoteOptions.footnoteDelta ?? 1.5,
        stripFootnotes: footnoteOptions.stripFootnotes ?? true,
      },
      calibration.pageBodyMargins[index]
    )
  );
  return {
    document,
    loadingTask,
    bytes,
    pages,
    language,
    direction: getTextDirection(language),
    ...calibration,
    horizontalRules,
    decisions,
  };
}

export { detectChapters };
