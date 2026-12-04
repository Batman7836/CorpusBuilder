import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { SourceDocument } from '../types/corpus';
import {
  countWords,
  normalizeEnglishText,
  normalizePersianText,
} from './persian';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParseProgress {
  stage: 'reading' | 'extracting' | 'normalizing';
  current: number;
  total: number;
}

function getFileType(fileName: string): 'pdf' | 'epub' | 'txt' {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.txt')) return 'txt';
  throw new Error(`Unsupported file format for "${fileName}". Please upload .pdf, .epub, or .txt.`);
}

function resolveZipPath(baseDir: string, relativeHref: string): string {
  const cleanHref = decodeURIComponent(relativeHref.split('#')[0]);
  if (!baseDir) return cleanHref.replace(/^\/+/, '');
  const parts = `${baseDir}/${cleanHref}`.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function extractTextFromHtml(htmlString: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');

  // Remove non-content tags
  doc.querySelectorAll('script, style, noscript, svg').forEach((el) => el.remove());

  const body = doc.body || doc.documentElement;
  if (!body) return '';

  const blockTags = new Set([
    'P',
    'DIV',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'LI',
    'BLOCKQUOTE',
    'SECTION',
    'ARTICLE',
    'TR',
    'DT',
    'DD',
  ]);

  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') {
      parts.push('\n');
      return;
    }

    const isBlock = blockTags.has(tag);
    if (isBlock) parts.push('\n');
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
    if (isBlock) parts.push('\n');
  };

  walk(body);

  return parts
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseEpubBuffer(
  buffer: ArrayBuffer,
  onProgress?: (p: ParseProgress) => void
): Promise<{ rawText: string; pageCount: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml');
  }

  const containerXml = await containerFile.async('string');
  const xmlParser = new DOMParser();
  const containerDoc = xmlParser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('Invalid EPUB: could not locate OPF package file.');
  }

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error(`Invalid EPUB: missing OPF file at ${opfPath}`);
  }

  const opfXml = await opfFile.async('string');
  const opfDoc = xmlParser.parseFromString(opfXml, 'application/xml');
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';

  const manifestMap = new Map<string, { href: string; mediaType: string }>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    const mediaType = item.getAttribute('media-type') ?? '';
    if (id && href) {
      manifestMap.set(id, { href, mediaType });
    }
  });

  const spineIds = Array.from(opfDoc.querySelectorAll('spine > itemref'))
    .map((el) => el.getAttribute('idref'))
    .filter((id): id is string => Boolean(id));

  const spineFiles: string[] = [];
  for (const idref of spineIds) {
    const entry = manifestMap.get(idref);
    if (!entry) continue;
    if (
      entry.mediaType.includes('html') ||
      entry.mediaType.includes('xhtml') ||
      /\.(x?html?|xml)$/i.test(entry.href)
    ) {
      spineFiles.push(resolveZipPath(opfDir, entry.href));
    }
  }

  // Fallback if spine was empty
  if (spineFiles.length === 0) {
    for (const [path] of Object.entries(zip.files)) {
      if (/\.(x?html?)$/i.test(path) && !zip.files[path].dir) {
        spineFiles.push(path);
      }
    }
    spineFiles.sort();
  }

  const chapters: string[] = [];
  for (let i = 0; i < spineFiles.length; i++) {
    onProgress?.({ stage: 'extracting', current: i + 1, total: spineFiles.length });
    const fileEntry = zip.file(spineFiles[i]);
    if (!fileEntry) continue;
    const html = await fileEntry.async('string');
    const text = extractTextFromHtml(html);
    if (text.trim()) {
      chapters.push(text.trim());
    }
  }

  return {
    rawText: chapters.join('\n\n'),
    pageCount: spineFiles.length,
  };
}

interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  onProgress?: (p: ParseProgress) => void
): Promise<{ rawText: string; pageCount: number }> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  const numPages = pdf.numPages;
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    onProgress?.({ stage: 'extracting', current: pageNum, total: numPages });
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    const lines: string[] = [];
    let currentLineParts: string[] = [];
    let lastY: number | null = null;

    for (const rawItem of content.items) {
      const item = rawItem as PdfTextItemLike;
      if (typeof item.str !== 'string') continue;

      const y = item.transform ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLineParts.length > 0) {
          lines.push(currentLineParts.join(''));
          currentLineParts = [];
        }
      }

      if (item.str.length > 0) {
        currentLineParts.push(item.str);
      }

      if (item.hasEOL) {
        lines.push(currentLineParts.join(''));
        currentLineParts = [];
        lastY = null;
      } else if (y !== null) {
        lastY = y;
      }
    }

    if (currentLineParts.length > 0) {
      lines.push(currentLineParts.join(''));
    }

    pageTexts.push(lines.join('\n'));
  }

  // Use \f page separator so normalizer can strip page numbers & running headers accurately
  return {
    rawText: pageTexts.join('\f'),
    pageCount: numPages,
  };
}

export async function parseUploadedFile(
  file: File,
  lang: 'en' | 'fa',
  onProgress?: (p: ParseProgress) => void
): Promise<SourceDocument> {
  const fileType = getFileType(file.name);
  onProgress?.({ stage: 'reading', current: 0, total: 1 });

  let rawText = '';
  let pageCount: number | undefined;

  if (fileType === 'txt') {
    rawText = await file.text();
  } else if (fileType === 'epub') {
    const buffer = await file.arrayBuffer();
    const res = await parseEpubBuffer(buffer, onProgress);
    rawText = res.rawText;
    pageCount = res.pageCount;
  } else if (fileType === 'pdf') {
    const buffer = await file.arrayBuffer();
    const res = await parsePdfBuffer(buffer, onProgress);
    rawText = res.rawText;
    pageCount = res.pageCount;
  }

  onProgress?.({ stage: 'normalizing', current: 1, total: 1 });
  const norm = lang === 'fa' ? normalizePersianText(rawText) : normalizeEnglishText(rawText);

  return {
    fileName: file.name,
    fileType,
    fileSize: file.size,
    pageCount,
    rawText,
    normalizedText: norm.normalizedText,
    wordCount: countWords(norm.normalizedText),
    charCount: norm.normalizedText.length,
    warnings: norm.warnings,
    stats: norm.stats,
  };
}
