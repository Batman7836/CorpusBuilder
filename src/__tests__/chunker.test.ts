import { describe, expect, it } from 'vitest';
import {
  buildProportionalChunks,
  calculateCostEstimate,
  splitTextIntoSentenceUnits,
} from '../utils/chunker';

describe('Proportional Chunking & Token Estimation', () => {
  it('splits English sentences correctly avoiding abbreviations', () => {
    const text = 'Dr. Watson arrived at 5 p.m. He looked at Mr. Holmes and smiled. "Remarkable!" he said.';
    const units = splitTextIntoSentenceUnits(text, 'en');
    expect(units.length).toBe(3);
    expect(units[0].text).toContain('Dr. Watson');
  });

  it('splits Persian text into sentence units', () => {
    const text = 'سلام دنیا. این یک آزمایش است! آیا درست کار می‌کند؟ بله.';
    const units = splitTextIntoSentenceUnits(text, 'fa');
    expect(units.length).toBe(4);
  });

  it('builds proportional chunks with overlap window', () => {
    const enText = Array.from({ length: 40 }, (_, i) => `Sentence ${i + 1} of the English book excerpt is long enough.`).join(' ');
    const faText = Array.from({ length: 40 }, (_, i) => `جمله شماره ${i + 1} از کتاب فارسی است.`).join(' ');

    const chunks = buildProportionalChunks(enText, faText, 200, 0.15);
    expect(chunks.length).toBeGreaterThan(1);

    for (const chunk of chunks) {
      expect(chunk.enText.length).toBeGreaterThan(0);
      expect(chunk.faText.length).toBeGreaterThan(0);
      expect(chunk.faStartRatio).toBeLessThanOrEqual(chunk.enStartRatio);
      expect(chunk.faEndRatio).toBeGreaterThanOrEqual(chunk.enEndRatio);
    }
  });

  it('calculates cost estimate correctly', () => {
    const enText = 'This is a sample text. '.repeat(100);
    const faText = 'این یک متن نمونه است. '.repeat(100);
    const chunks = buildProportionalChunks(enText, faText, 300, 0.15);

    const est = calculateCostEstimate(chunks, 'gemini-3.5-flash-lite');
    expect(est.chunkCount).toBe(chunks.length);
    expect(est.estimatedTotalCostUsd).toBeGreaterThan(0);
  });
});
