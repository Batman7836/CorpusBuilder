import type { FolioLanguage, FolioLine, TextDirection } from './types';

const PERSIAN_ARABIC_SCRIPT = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;

export function normalizeFolioText(text: string): string {
  return text.normalize('NFKC').replace(/\u064A|\u0649/g, 'ی').replace(/\u0643/g, 'ک');
}

export function detectFolioLanguage(text: string): FolioLanguage {
  const persianCharacters = text.match(PERSIAN_ARABIC_SCRIPT)?.length ?? 0;
  const latinCharacters = text.match(/[A-Za-z]/g)?.length ?? 0;
  return persianCharacters > latinCharacters ? 'fa' : 'en';
}

export function getTextDirection(language: FolioLanguage): TextDirection {
  return language === 'fa' ? 'rtl' : 'ltr';
}

export function reconstructLine(spans: FolioLine[], direction: TextDirection): string {
  return [...spans]
    .sort((left, right) => direction === 'rtl' ? right.x0 - left.x0 : left.x0 - right.x0)
    .map((span) => span.text.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+([,.;:!?،؛؟])/g, '$1')
    .trim();
}
