import { describe, expect, it } from 'vitest';
import type { AlignedSegment } from '../types/corpus';
import {
  buildAntPConcZip,
  buildTmx14b,
  escapeXml,
  prepareAntPConcLines,
  sanitizeSegmentForLineCorpus,
} from '../utils/export';

describe('Export Module (AntPConc & TMX 1.4b)', () => {
  const sampleSegments: AlignedSegment[] = [
    {
      id: '1',
      chunkIndex: 0,
      en: 'First line.\nSecond line part.',
      fa: 'خط اول.\nبخش خط دوم.',
      confidence: 'high',
    },
    {
      id: '2',
      chunkIndex: 0,
      en: 'Omitted in translation',
      fa: '',
      confidence: 'low',
    },
    {
      id: '3',
      chunkIndex: 0,
      en: 'Complete sentence & test <symbol>.',
      fa: 'جمله کامل و آزمایشی.',
      confidence: 'high',
    },
  ];

  it('replaces internal newlines with spaces for AntPConc 1:1 line alignment', () => {
    const sanitized = sanitizeSegmentForLineCorpus('First line.\nSecond line part.');
    expect(sanitized).toBe('First line. Second line part.');
  });

  it('prepares AntPConc lines skipping or including empty rows', () => {
    const excluded = prepareAntPConcLines(sampleSegments, 'test_proj', false);
    expect(excluded.enLines.length).toBe(2);
    expect(excluded.skippedCount).toBe(1);

    const included = prepareAntPConcLines(sampleSegments, 'test_proj', true);
    expect(included.enLines.length).toBe(3);
  });

  it('escapes XML special characters for TMX 1.4b', () => {
    expect(escapeXml('AT&T <test> "quote"')).toBe('AT&amp;T &lt;test&gt; &quot;quote&quot;');
  });

  it('generates valid TMX 1.4b XML with domain and source metadata', () => {
    const taggedSegments = sampleSegments.map((segment) => ({
      ...segment,
      chapterTitle: 'Preface & Introduction',
    }));
    const { xml, unitCount } = buildTmx14b(taggedSegments, {
      domain: 'Literature',
      sourceTitle: 'The Clockmaker',
      includeEmpty: false,
    });

    expect(unitCount).toBe(2);
    expect(xml).toContain('<!DOCTYPE tmx SYSTEM "tmx14.dtd">');
    expect(xml).toContain('<tmx version="1.4">');
    expect(xml).toContain('<prop type="x-Domain">Literature</prop>');
    expect(xml).toContain('<prop type="x-Source">The Clockmaker</prop>');
    expect(xml).toContain('<prop type="x-Section">Preface &amp; Introduction</prop>');
    expect(xml).toContain('<tuv xml:lang="en-US">');
    expect(xml).toContain('<tuv xml:lang="fa-IR">');
  });

  it('builds valid AntPConc zip bundle', async () => {
    const { blob, fileName, lineCount } = await buildAntPConcZip(
      sampleSegments,
      'My Corpus',
      false
    );
    expect(fileName).toBe('my_corpus_antpconc.zip');
    expect(lineCount).toBe(2);
    expect(blob.size).toBeGreaterThan(0);
  });
});
