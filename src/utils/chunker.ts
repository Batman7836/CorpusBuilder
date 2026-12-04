import type { ChunkPair, CostEstimate } from '../types/corpus';
import { countWords } from './persian';

interface SpanUnit {
  text: string;
  start: number;
  end: number;
  words: number;
}

const EN_ABBREVIATIONS = new Set([
  'mr.',
  'mrs.',
  'ms.',
  'dr.',
  'prof.',
  'sr.',
  'jr.',
  'st.',
  'vs.',
  'etc.',
  'e.g.',
  'i.e.',
  'fig.',
  'vol.',
  'no.',
  'pp.',
  'ch.',
  'p.m.',
  'a.m.',
  'pm.',
  'am.',
]);

/**
 * Splits normalized text into sentence-level units while tracking exact character offsets.
 * Preserves paragraph boundaries so chunking cleanly follows natural text structure.
 */
export function splitTextIntoSentenceUnits(text: string, lang: 'en' | 'fa'): SpanUnit[] {
  const units: SpanUnit[] = [];
  if (!text.trim()) return units;

  // Walk paragraphs separated by blank lines or single newlines when sentences end
  const paragraphRe = /[^\n]+(?:\n(?![ \t]*\n)[^\n]+)*/g;
  let paraMatch: RegExpExecArray | null;

  while ((paraMatch = paragraphRe.exec(text)) !== null) {
    const paraText = paraMatch[0];
    const paraStart = paraMatch.index;

    const sentenceTerminators =
      lang === 'fa' ? /([.!؟؛…]+["»”')\]\u200C]*)(?:\s+|$)/g : /([.!?…]+["”')\]»]*)(?:\s+|$)/g;

    let cursor = 0;
    let termMatch: RegExpExecArray | null;

    while ((termMatch = sentenceTerminators.exec(paraText)) !== null) {
      const endInPara = termMatch.index + termMatch[1].length;
      const candidate = paraText.slice(cursor, endInPara).trim();

      if (lang === 'en') {
        const lastToken = candidate.split(/\s+/).pop()?.toLowerCase() ?? '';
        if (EN_ABBREVIATIONS.has(lastToken) && termMatch.index + termMatch[0].length < paraText.length) {
          continue;
        }
        // Avoid splitting single initials like "J. K. Rowling"
        if (/^[A-Z]\.$/.test(lastToken) && termMatch.index + termMatch[0].length < paraText.length) {
          continue;
        }
      }

      if (candidate.length > 0) {
        const rawSliceStart = paraText.indexOf(candidate, cursor);
        const start = paraStart + (rawSliceStart >= 0 ? rawSliceStart : cursor);
        const end = paraStart + endInPara;
        units.push({
          text: candidate,
          start,
          end,
          words: countWords(candidate),
        });
      }
      cursor = termMatch.index + termMatch[0].length;
    }

    if (cursor < paraText.length) {
      const tail = paraText.slice(cursor).trim();
      if (tail.length > 0) {
        const rawSliceStart = paraText.indexOf(tail, cursor);
        const start = paraStart + (rawSliceStart >= 0 ? rawSliceStart : cursor);
        units.push({
          text: tail,
          start,
          end: paraStart + paraText.length,
          words: countWords(tail),
        });
      }
    }
  }

  return units;
}

/**
 * Estimates tokens conservatively for bilingual EN/FA text.
 * English ~ 1.35 tokens/word; Persian ~ 2.2 tokens/word (subword tokenization is denser for Persian).
 */
export function estimateTokens(text: string, lang: 'en' | 'fa'): number {
  const words = countWords(text);
  if (words === 0) return 0;
  return Math.ceil(words * (lang === 'fa' ? 2.25 : 1.35));
}

export function buildProportionalChunks(
  enText: string,
  faText: string,
  targetWordsPerChunk = 1600,
  overlapRatio = 0.15
): ChunkPair[] {
  const cleanEn = enText.trim();
  const cleanFa = faText.trim();
  if (!cleanEn || !cleanFa) return [];

  const clampedTarget = Math.max(100, Math.min(4000, targetWordsPerChunk));
  const clampedOverlap = Math.max(0, Math.min(0.4, overlapRatio));

  const enUnits = splitTextIntoSentenceUnits(cleanEn, 'en');
  const faUnits = splitTextIntoSentenceUnits(cleanFa, 'fa');

  if (enUnits.length === 0 || faUnits.length === 0) return [];

  // Group English sentence units into chunks around targetWordsPerChunk
  const enGroups: SpanUnit[][] = [];
  let currentGroup: SpanUnit[] = [];
  let currentWords = 0;

  for (const unit of enUnits) {
    if (currentGroup.length > 0 && currentWords + unit.words > clampedTarget) {
      enGroups.push(currentGroup);
      currentGroup = [];
      currentWords = 0;
    }
    currentGroup.push(unit);
    currentWords += unit.words;
  }
  if (currentGroup.length > 0) {
    // If trailing chunk is tiny (<25% of target) and there's a previous chunk, merge it into previous
    if (enGroups.length > 0 && currentWords < clampedTarget * 0.25) {
      enGroups[enGroups.length - 1].push(...currentGroup);
    } else {
      enGroups.push(currentGroup);
    }
  }

  const enTotalLen = cleanEn.length;
  const faTotalLen = cleanFa.length;

  return enGroups.map((group, index) => {
    const enStartChar = group[0].start;
    const enEndChar = group[group.length - 1].end;
    const enChunkText = cleanEn.slice(enStartChar, enEndChar).trim();

    const enStartRatio = enStartChar / enTotalLen;
    const enEndRatio = enEndChar / enTotalLen;
    const spanRatio = Math.max(0.02, enEndRatio - enStartRatio);

    // 15% overlap window relative to chunk span on both start and end of Persian slice
    const faPad = spanRatio * clampedOverlap;
    const faTargetStartRatio = Math.max(0, enStartRatio - faPad);
    const faTargetEndRatio = Math.min(1, enEndRatio + faPad);

    const faTargetStartChar = Math.floor(faTargetStartRatio * faTotalLen);
    const faTargetEndChar = Math.ceil(faTargetEndRatio * faTotalLen);

    // Snap to Persian sentence boundaries covering [faTargetStartChar, faTargetEndChar]
    let firstIdx = faUnits.findIndex((u) => u.end >= faTargetStartChar);
    if (firstIdx === -1) firstIdx = 0;

    let lastIdx = faUnits.length - 1;
    for (let i = faUnits.length - 1; i >= 0; i--) {
      if (faUnits[i].start <= faTargetEndChar) {
        lastIdx = i;
        break;
      }
    }
    if (lastIdx < firstIdx) {
      lastIdx = firstIdx;
    }

    const faStartChar = faUnits[firstIdx].start;
    const faEndChar = faUnits[lastIdx].end;
    const faChunkText = cleanFa.slice(faStartChar, faEndChar).trim();

    const faStartRatio = faStartChar / faTotalLen;
    const faEndRatio = faEndChar / faTotalLen;

    // Prompt + system instruction overhead (~450 tokens) + EN chunk + FA window
    const estimatedInputTokens =
      450 + estimateTokens(enChunkText, 'en') + estimateTokens(faChunkText, 'fa');
    // Structured JSON output contains both EN + FA segments + JSON keys/confidence
    const estimatedOutputTokens = Math.ceil(
      (estimateTokens(enChunkText, 'en') + estimateTokens(faChunkText, 'fa') * 0.85) * 1.25
    );

    return {
      index,
      enText: enChunkText,
      faText: faChunkText,
      enWordCount: countWords(enChunkText),
      faWordCount: countWords(faChunkText),
      enStartRatio,
      enEndRatio,
      faStartRatio,
      faEndRatio,
      estimatedInputTokens,
      estimatedOutputTokens,
      status: 'pending',
      attempts: 0,
    };
  });
}

export function calculateCostEstimate(
  chunks: ChunkPair[],
  modelId: string
): CostEstimate {
  const totalEnWords = chunks.reduce((acc, c) => acc + c.enWordCount, 0);
  const totalFaWords = chunks.reduce((acc, c) => acc + c.faWordCount, 0);
  const estimatedInputTokens = chunks.reduce((acc, c) => acc + c.estimatedInputTokens, 0);
  const estimatedOutputTokens = chunks.reduce((acc, c) => acc + c.estimatedOutputTokens, 0);

  // Pricing for gemini-3.5-flash-lite: $0.30 / 1M input, $2.50 / 1M output
  const isFlashLite = modelId === 'gemini-3.5-flash-lite';
  const inputRatePerMillion = isFlashLite ? 0.3 : 0.3;
  const outputRatePerMillion = isFlashLite ? 2.5 : 2.5;

  const estimatedInputCostUsd = (estimatedInputTokens / 1_000_000) * inputRatePerMillion;
  const estimatedOutputCostUsd = (estimatedOutputTokens / 1_000_000) * outputRatePerMillion;

  return {
    chunkCount: chunks.length,
    totalEnWords,
    totalFaWords,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedInputCostUsd,
    estimatedOutputCostUsd,
    estimatedTotalCostUsd: estimatedInputCostUsd + estimatedOutputCostUsd,
    modelId,
    isExactModelPricing: isFlashLite,
  };
}
