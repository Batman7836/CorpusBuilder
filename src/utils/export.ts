import JSZip from 'jszip';
import type { AlignedSegment } from '../types/corpus';

export function sanitizeProjectSlug(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF_-]+/gi, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'corpus_project';
}

/**
 * Strictly replaces internal \r or \n sequences with a single space
 * so that Line N in English always maps 1:1 to Line N in Persian.
 */
export function sanitizeSegmentForLineCorpus(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export interface AntPConcResult {
  enLines: string[];
  faLines: string[];
  enFileName: string;
  faFileName: string;
  zipFileName: string;
  skippedCount: number;
}

export function prepareAntPConcLines(
  segments: AlignedSegment[],
  projectName: string,
  includeEmpty: boolean
): AntPConcResult {
  const slug = sanitizeProjectSlug(projectName);
  const enLines: string[] = [];
  const faLines: string[] = [];
  let skippedCount = 0;

  for (const seg of segments) {
    const en = sanitizeSegmentForLineCorpus(seg.en);
    const fa = sanitizeSegmentForLineCorpus(seg.fa);

    if (!includeEmpty && (!en || !fa)) {
      skippedCount++;
      continue;
    }
    enLines.push(en);
    faLines.push(fa);
  }

  return {
    enLines,
    faLines,
    enFileName: `${slug}_en.txt`,
    faFileName: `${slug}_fa.txt`,
    zipFileName: `${slug}_antpconc.zip`,
    skippedCount,
  };
}

export async function buildAntPConcZip(
  segments: AlignedSegment[],
  projectName: string,
  includeEmpty = false
): Promise<{ blob: Blob; fileName: string; lineCount: number; skippedCount: number }> {
  const prepared = prepareAntPConcLines(segments, projectName, includeEmpty);
  const zip = new JSZip();

  zip.file(prepared.enFileName, prepared.enLines.join('\n') + (prepared.enLines.length ? '\n' : ''));
  zip.file(prepared.faFileName, prepared.faLines.join('\n') + (prepared.faLines.length ? '\n' : ''));

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    fileName: prepared.zipFileName,
    lineCount: prepared.enLines.length,
    skippedCount: prepared.skippedCount,
  };
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface TmxExportOptions {
  domain: string;
  sourceTitle: string;
  sectionTitle?: string;
  includeEmpty?: boolean;
  creationToolVersion?: string;
}

export function buildTmx14b(
  segments: AlignedSegment[],
  options: TmxExportOptions
): { xml: string; unitCount: number; skippedCount: number } {
  const domain = options.domain.trim() || 'General';
  const sourceTitle = options.sourceTitle.trim() || 'Untitled Source';
  const includeEmpty = options.includeEmpty ?? false;
  const creationDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

  const tuBlocks: string[] = [];
  let skippedCount = 0;

  for (const seg of segments) {
    const en = seg.en.trim();
    const fa = seg.fa.trim();
    if (!includeEmpty && (!en || !fa)) {
      skippedCount++;
      continue;
    }

    tuBlocks.push(
      `    <tu creationdate="${creationDate}">\n` +
        `      <prop type="x-Domain">${escapeXml(domain)}</prop>\n` +
        `      <prop type="x-Source">${escapeXml(sourceTitle)}</prop>\n` +
        `      <prop type="x-Section">${escapeXml(seg.chapterTitle ?? options.sectionTitle ?? '')}</prop>\n` +
        `      <tuv xml:lang="en-US">\n` +
        `        <seg>${escapeXml(en)}</seg>\n` +
        `      </tuv>\n` +
        `      <tuv xml:lang="fa-IR">\n` +
        `        <seg>${escapeXml(fa)}</seg>\n` +
        `      </tuv>\n` +
        `    </tu>`
    );
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!DOCTYPE tmx SYSTEM "tmx14.dtd">\n` +
    `<tmx version="1.4">\n` +
    `  <header\n` +
    `    creationtool="CorpusBuilder"\n` +
    `    creationtoolversion="${escapeXml(options.creationToolVersion ?? '1.0.0')}"\n` +
    `    datatype="PlainText"\n` +
    `    segtype="sentence"\n` +
    `    adminlang="en-US"\n` +
    `    srclang="en-US"\n` +
    `    o-tmf="unknown" />\n` +
    `  <body>\n` +
    (tuBlocks.length > 0 ? tuBlocks.join('\n') + '\n' : '') +
    `  </body>\n` +
    `</tmx>\n`;

  return {
    xml,
    unitCount: tuBlocks.length,
    skippedCount,
  };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
