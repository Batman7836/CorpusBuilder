import JSZip from 'jszip';
import { PDFDocument, rgb } from 'pdf-lib';
import { extractChapterText } from './chapters';
import type { DetectedChapter, FolioPdf, PageDecision, PageOverride } from './types';

export interface FolioExportOptions {
  overrides: PageOverride[];
  cutLines: number[];
  decisions: PageDecision[];
  stripPageNumbers: boolean;
}

function safeFileName(value: string): string {
  return value.trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\s+/g, '_') || 'chapter';
}

function decisionForPage(index: number, options: FolioExportOptions): PageDecision {
  const override = options.overrides[index] ?? 'auto';
  const automatic = options.decisions[index] ?? { kind: 'clean', cutLine: null, reason: '', poemPreserved: false };
  if (override === 'keep') return { kind: 'clean', cutLine: null, reason: 'Kept by user.', poemPreserved: false };
  if (override === 'drop') return { kind: 'dropped', cutLine: 0, reason: 'Dropped by user.', poemPreserved: false };
  if (override === 'partial') {
    return {
      kind: 'partial',
      cutLine: (options.cutLines[index] ?? 0.75) * 1000,
      reason: 'Masked by user.',
      poemPreserved: false,
    };
  }
  return automatic;
}

function effectiveDecisions(pdf: FolioPdf, options: FolioExportOptions): PageDecision[] {
  return pdf.pages.map((page, index) => {
    const decision = decisionForPage(index, options);
    if (decision.kind === 'partial' && options.overrides[index] === 'partial') {
      return { ...decision, cutLine: (options.cutLines[index] ?? 0.75) * page.height };
    }
    return decision;
  });
}

export function getCleanChapterText(
  chapter: DetectedChapter,
  pdf: FolioPdf,
  options: FolioExportOptions
): string {
  return extractChapterText(chapter, pdf.pages, effectiveDecisions(pdf, options), options.stripPageNumbers);
}

export async function buildMaskedChapterPdf(
  chapter: DetectedChapter,
  pdf: FolioPdf,
  options: FolioExportOptions
): Promise<Uint8Array> {
  const source = await PDFDocument.load(pdf.bytes);
  const output = await PDFDocument.create();
  const decisions = effectiveDecisions(pdf, options);
  for (let pageNumber = chapter.startPage; pageNumber <= chapter.endPage; pageNumber++) {
    const decision = decisions[pageNumber - 1];
    if (decision?.kind === 'dropped') continue;
    const [page] = await output.copyPages(source, [pageNumber - 1]);
    output.addPage(page);
    if (decision?.kind === 'partial' && decision.cutLine !== null) {
      const { width, height } = page.getSize();
      const originalHeight = pdf.pages[pageNumber - 1]?.height ?? height;
      const maskedHeight = Math.max(0, Math.min(height, (originalHeight - decision.cutLine) / originalHeight * height));
      if (maskedHeight > 0) {
        page.drawRectangle({
          x: 0,
          y: 0,
          width,
          height: maskedHeight,
          color: rgb(0, 0, 0),
        });
      }
    }
  }
  return output.save();
}

export async function buildCleanReflowedPdf(
  chapter: DetectedChapter,
  pdf: FolioPdf,
  options: FolioExportOptions
): Promise<Uint8Array> {
  const output = await PDFDocument.create();
  const text = getCleanChapterText(chapter, pdf, options);
  const lines = text.split(/\r?\n/);
  const canvas = document.createElement('canvas');
  canvas.width = 1224;
  canvas.height = 1584;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create a canvas for the clean PDF export.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#111827';
  context.direction = pdf.direction;
  context.textAlign = pdf.direction === 'rtl' ? 'right' : 'left';
  const canvasFont = `28px ${pdf.direction === 'rtl' ? 'Vazirmatn, Tahoma, sans-serif' : 'Arial, sans-serif'}`;
  context.font = canvasFont;

  const margin = 96;
  const maxWidth = canvas.width - margin * 2;
  const lineHeight = 42;
  let y = margin;
  let pageHasText = false;
  const pages: Array<HTMLCanvasElement> = [];
  const drawPage = () => {
    const snapshot = document.createElement('canvas');
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;
    const snapshotContext = snapshot.getContext('2d');
    if (!snapshotContext) throw new Error('Could not snapshot a clean PDF page.');
    snapshotContext.drawImage(canvas, 0, 0);
    pages.push(snapshot);
  };
  for (const paragraph of lines) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (context.measureText(candidate).width > maxWidth && current) {
        context.fillText(current, pdf.direction === 'rtl' ? canvas.width - margin : margin, y, maxWidth);
        pageHasText = true;
        y += lineHeight;
        current = word;
      } else {
        current = candidate;
      }
      if (y > canvas.height - margin && pageHasText) {
        drawPage();
        pageHasText = false;
        canvas.width = 1224;
        canvas.height = 1584;
        const nextContext = canvas.getContext('2d');
        if (!nextContext) throw new Error('Could not create a page for the clean PDF export.');
        nextContext.fillStyle = '#ffffff';
        nextContext.fillRect(0, 0, canvas.width, canvas.height);
        nextContext.fillStyle = '#111827';
        nextContext.direction = pdf.direction;
        nextContext.textAlign = pdf.direction === 'rtl' ? 'right' : 'left';
        nextContext.font = canvasFont;
        y = margin;
        context.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    if (current) {
      context.fillText(current, pdf.direction === 'rtl' ? canvas.width - margin : margin, y, maxWidth);
      pageHasText = true;
      y += lineHeight;
    }
    y += lineHeight * 0.55;
  }
  if (pageHasText || pages.length === 0) drawPage();
  for (const pageCanvas of pages) {
    const blob = await new Promise<Blob>((resolve, reject) => {
      pageCanvas.toBlob((result) => result ? resolve(result) : reject(new Error('Could not encode a clean PDF page.')), 'image/png');
    });
    const imageBytes = new Uint8Array(await blob.arrayBuffer());
    const image = await output.embedPng(imageBytes);
    const page = output.addPage([612, 792]);
    page.drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  }
  return output.save();
}

function downloadBytes(bytes: Uint8Array, name: string, type: string): void {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function downloadChapter(
  kind: 'masked' | 'clean' | 'text',
  chapter: DetectedChapter,
  pdf: FolioPdf,
  options: FolioExportOptions
): Promise<void> {
  const base = safeFileName(chapter.title || `Chapter_${chapter.number}`);
  if (kind === 'text') {
    downloadBytes(new TextEncoder().encode(getCleanChapterText(chapter, pdf, options)), `${base}.txt`, 'text/plain;charset=utf-8');
  } else if (kind === 'masked') {
    downloadBytes(await buildMaskedChapterPdf(chapter, pdf, options), `${base}_masked.pdf`, 'application/pdf');
  } else {
    downloadBytes(await buildCleanReflowedPdf(chapter, pdf, options), `${base}_clean.pdf`, 'application/pdf');
  }
}

export async function downloadSelectedZip(
  chapters: DetectedChapter[],
  pdf: FolioPdf,
  options: FolioExportOptions
): Promise<void> {
  const zip = new JSZip();
  for (const chapter of chapters) {
    const base = safeFileName(chapter.title || `Chapter_${chapter.number}`);
    zip.file(`${base}.txt`, getCleanChapterText(chapter, pdf, options));
    zip.file(`${base}_masked.pdf`, await buildMaskedChapterPdf(chapter, pdf, options));
    zip.file(`${base}_clean.pdf`, await buildCleanReflowedPdf(chapter, pdf, options));
  }
  downloadBytes(await zip.generateAsync({ type: 'uint8array' }), 'chapters.zip', 'application/zip');
}
