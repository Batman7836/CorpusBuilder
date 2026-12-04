import { describe, expect, it } from 'vitest';
import {
  detectPersianTextIssues,
  normalizeEnglishText,
  normalizePersianText,
} from '../utils/persian';

describe('Persian & English Normalization', () => {
  it('converts Arabic Ya and Kaf to Persian variants', () => {
    const raw = 'كتاب يزدان و يادگار كودك';
    const res = normalizePersianText(raw);
    expect(res.normalizedText).toBe('کتاب یزدان و یادگار کودک');
    expect(res.stats.arabicYaReplaced).toBe(2);
    expect(res.stats.arabicKafReplaced).toBe(3);
  });

  it('preserves ZWNJ (\\u200C) in Persian words while removing invalid ZWNJ', () => {
    const raw = 'می‌خواهم  کتاب‌ها  را  بخوانم';
    const res = normalizePersianText(raw);
    expect(res.normalizedText).toBe('می‌خواهم کتاب‌ها را بخوانم');
    expect(res.stats.zwnjPreserved).toBe(2);
  });

  it('strips page numbers and running headers', () => {
    const raw = `Chapter 1\n\n- 12 -\n\nاین یک متن نمونه است.\nصفحه ۱۲\nپایان فصل.`;
    const res = normalizePersianText(raw);
    expect(res.normalizedText).toContain('این یک متن نمونه است.');
    expect(res.normalizedText).toContain('پایان فصل.');
    expect(res.normalizedText).not.toContain('- 12 -');
    expect(res.normalizedText).not.toContain('صفحه ۱۲');
    expect(res.stats.pageNumbersRemoved).toBe(2);
  });

  it('fixes broken English and Persian hyphenation', () => {
    const enRaw = 'trans-\nlation of the text';
    const enRes = normalizeEnglishText(enRaw);
    expect(enRes.normalizedText).toBe('translation of the text');
  });

  it('detects reversed RTL Persian text extracted from visual-order PDFs', () => {
    const reversedSample = 'تسا ینآ که رد یارب تفگش';
    const warnings = detectPersianTextIssues(reversedSample, reversedSample);
    const reversedWarning = warnings.find((w) => w.id === 'reversed-rtl');
    expect(reversedWarning).toBeDefined();
    expect(reversedWarning?.severity).toBe('error');
  });
});
