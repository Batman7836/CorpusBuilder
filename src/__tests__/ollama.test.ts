import { describe, expect, it } from 'vitest';
import {
  alignSentencesWithDP,
  mapSimilarityToConfidence,
  parseOllamaAlignmentJsonResponse,
  prepareEmbeddingAlignment,
} from '../services/ollamaAligner';

describe('Ollama Alignment Service', () => {
  it('parses Ollama structured pairs JSON', () => {
    const pairs = parseOllamaAlignmentJsonResponse(
      JSON.stringify({
        pairs: [
          { en: 'Hello.', fa: 'سلام.', confidence: 'high', note: 'Exact match' },
          { en: 'There.', fa: '', confidence: 'low' },
        ],
      })
    );

    expect(pairs).toHaveLength(2);
    expect(pairs[0]).toMatchObject({ en: 'Hello.', fa: 'سلام.', confidence: 'high' });
    expect(pairs[1].confidence).toBe('low');
  });

  it('creates 64-sentence embedding batches for each language', () => {
    const prepared = prepareEmbeddingAlignment(
      Array.from({ length: 65 }, (_, i) => `English sentence ${i + 1}.`).join(' '),
      Array.from({ length: 65 }, (_, i) => `جمله فارسی ${i + 1}.`).join(' '),
      64
    );

    expect(prepared.enSentences.length).toBe(65);
    expect(prepared.faSentences.length).toBe(65);
    expect(prepared.batches).toHaveLength(4);
    expect(prepared.batches.filter((batch) => batch.side === 'en')).toHaveLength(2);
    expect(prepared.batches.filter((batch) => batch.side === 'fa')).toHaveLength(2);
  });

  it('maps embedding similarity thresholds to confidence badges', () => {
    expect(mapSimilarityToConfidence(0.72)).toBe('high');
    expect(mapSimilarityToConfidence(0.71)).toBe('medium');
    expect(mapSimilarityToConfidence(0.55)).toBe('medium');
    expect(mapSimilarityToConfidence(0.549)).toBe('low');
  });

  it('aligns identical one-to-one sentences without text hallucination', () => {
    const en = ['Hello.', 'Goodbye.'];
    const fa = ['سلام.', 'خداحافظ.'];
    const enVectors = [[1, 0], [0, 1]];
    const faVectors = [[1, 0], [0, 1]];

    const segments = alignSentencesWithDP(en, enVectors, fa, faVectors);

    expect(segments).toHaveLength(2);
    expect(segments[0]).toMatchObject({ en: 'Hello.', fa: 'سلام.' });
    expect(segments[1]).toMatchObject({ en: 'Goodbye.', fa: 'خداحافظ.' });
  });
});
