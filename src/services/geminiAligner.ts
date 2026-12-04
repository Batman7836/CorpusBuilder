import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import type {
  AlignedSegment,
  AlignedSegmentDraft,
  ChunkPair,
  ConfidenceLevel,
  ThinkingLevelOption,
} from '../types/corpus';
import { createSegmentId } from '../utils/proofreadOps';

export const ALIGNMENT_RESPONSE_SCHEMA: Schema = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      en: { type: Type.STRING },
      fa: { type: Type.STRING },
      confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
      note: { type: Type.STRING },
    },
    required: ['en', 'fa', 'confidence'],
  },
};

export const ALIGNMENT_SYSTEM_INSTRUCTION = `You are a professional Persian–English corpus linguist and literary alignment specialist.

Your task is to align an English book excerpt with its corresponding Persian translation window at the sentence level.

Strict Rules:
1. Align sentences 1-to-1 wherever possible. When a literary translator merges or splits sentences across languages, align 1-to-2 or 2-to-1 cleanly in a single row so meaning matches completely.
2. PRESERVE EXACT ORIGINAL WORDING in both English and Persian. Never translate, paraphrase, rewrite, normalize away meaningful punctuation, or "improve" either text.
3. The Persian text includes an extra ~15% overlap window at the start and end to handle chapter/page boundary drift. IGNORE extra Persian sentences at the leading/trailing edges that correspond to text outside the given English excerpt, as well as duplicate boundary sentences already outside the English span.
4. If an English sentence is genuinely omitted/untranslated in the Persian window, output its exact English text with "fa": "" and "confidence": "low", with a brief note (e.g., "Omitted in translation").
5. Conversely, if a Persian sentence within the aligned English span has no English counterpart (an added translator sentence inside the passage), output "en": "" with the exact Persian text and "confidence": "low".
6. Assign "confidence":
   - "high": clear semantic correspondence and intact boundaries.
   - "medium": free/literary translation, 1-to-2 / 2-to-1 merge, or minor uncertainty.
   - "low": partial match, omission/addition (empty side), or ambiguous alignment.
7. Output ONLY valid JSON matching the provided schema.`;

export interface AlignChunkOptions {
  apiKey: string;
  modelId: string;
  thinkingLevel: ThinkingLevelOption;
  chunk: ChunkPair;
  totalChunks: number;
  signal?: AbortSignal;
  onRetry?: (attempt: number, delayMs: number, reason: string) => void;
}

export interface AlignChunkResult {
  segments: AlignedSegmentDraft[];
  inputTokens?: number;
  outputTokens?: number;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return false;
  const msg = err instanceof Error ? err.message : String(err);
  return /429|500|502|503|504|rate.?limit|quota|resource.?exhausted|overloaded|timeout|network|fetch/i.test(
    msg
  );
}

export function parseAlignmentJsonResponse(rawText: string): AlignedSegmentDraft[] {
  let cleaned = rawText.trim();
  if (!cleaned) {
    throw new Error('Gemini returned an empty response.');
  }

  // Strip accidental markdown code fences if a custom model wraps JSON
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(
      `Failed to parse structured JSON from model output: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error('Model response JSON is not an array of aligned segments.');
  }

  return parsed.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid segment entry at index ${idx}.`);
    }
    const record = item as Record<string, unknown>;
    const en = typeof record.en === 'string' ? record.en : '';
    const fa = typeof record.fa === 'string' ? record.fa : '';
    const rawConf = typeof record.confidence === 'string' ? record.confidence.toLowerCase() : 'medium';
    const confidence: ConfidenceLevel =
      rawConf === 'high' || rawConf === 'medium' || rawConf === 'low' ? rawConf : 'medium';
    const note = typeof record.note === 'string' && record.note.trim() ? record.note.trim() : undefined;

    return { en, fa, confidence, note };
  });
}

export async function alignChunkWithGemini(options: AlignChunkOptions): Promise<AlignChunkResult> {
  const { apiKey, modelId, thinkingLevel, chunk, totalChunks, signal, onRetry } = options;

  if (!apiKey.trim()) {
    throw new Error('Gemini API key is required. Please configure it in Settings.');
  }

  const ai = new GoogleGenAI({ apiKey: apiKey.trim() });

  const userPrompt = `Chunk ${chunk.index + 1} of ${totalChunks}

=== ENGLISH SOURCE EXCERPT ===
${chunk.enText}

=== PERSIAN TRANSLATION WINDOW (includes ~15% boundary overlap) ===
${chunk.faText}`;

  const maxAttempts = 5;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const sdkThinkingLevel =
        thinkingLevel === 'MEDIUM' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;

      // IMPORTANT: Do NOT pass frequencyPenalty, presencePenalty, temperature, topK, or topP
      // as they are unsupported/ignored on gemini-3.5-flash-lite.
      const response = await ai.models.generateContent({
        model: modelId,
        contents: userPrompt,
        config: {
          systemInstruction: ALIGNMENT_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: ALIGNMENT_RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: sdkThinkingLevel,
          },
          abortSignal: signal,
        },
      });

      const text = response.text ?? '';
      const segments = parseAlignmentJsonResponse(text);

      return {
        segments,
        inputTokens: response.usageMetadata?.promptTokenCount,
        outputTokens: response.usageMetadata?.candidatesTokenCount,
      };
    } catch (err) {
      lastError = err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (attempt < maxAttempts && isRetryableError(err)) {
        const baseDelay = 1500 * Math.pow(2, attempt - 1);
        const jitter = Math.floor(Math.random() * 600);
        const delayMs = Math.min(30000, baseDelay + jitter);
        const reason = err instanceof Error ? err.message : String(err);
        onRetry?.(attempt, delayMs, reason);
        await sleep(delayMs, signal);
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Alignment failed after retries.');
}

function normalizeForDedupe(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s\u200C]+/g, ' ')
    .replace(/^[«»"'“”()[\].,!؟؛:…-]+|[«»"'“”()[\].,!؟؛:…-]+$/g, '')
    .trim();
}

function isBoundaryMatch(a: AlignedSegmentDraft, b: AlignedSegmentDraft): boolean {
  const aEn = normalizeForDedupe(a.en);
  const bEn = normalizeForDedupe(b.en);
  const aFa = normalizeForDedupe(a.fa);
  const bFa = normalizeForDedupe(b.fa);

  if (aEn && bEn && aEn === bEn && aFa && bFa && aFa === bFa) {
    return true;
  }
  // If one chunk emitted the sentence with empty counterpart and the adjacent chunk aligned it properly
  if (aEn && bEn && aEn.length >= 18 && aEn === bEn) {
    return true;
  }
  if (aFa && bFa && aFa.length >= 18 && aFa === bFa) {
    return true;
  }
  return false;
}

/**
 * Stitches completed chunks in order and deduplicates overlapping boundary segments at chunk seams.
 * If an overlapping seam pair has one incomplete (empty side) and one complete version, keeps the complete one.
 */
export function stitchAlignedChunks(chunks: ChunkPair[]): AlignedSegment[] {
  const sorted = [...chunks].sort((a, b) => a.index - b.index);
  const stitched: AlignedSegment[] = [];

  for (const chunk of sorted) {
    if (chunk.status !== 'completed' || !chunk.segments || chunk.segments.length === 0) {
      continue;
    }

    const tailWindowSize = Math.min(8, stitched.length);
    const tailStart = stitched.length - tailWindowSize;

    for (let i = 0; i < chunk.segments.length; i++) {
      const seg = chunk.segments[i];
      // Skip completely empty rows produced accidentally by the model
      if (!seg.en.trim() && !seg.fa.trim()) continue;

      let isDuplicate = false;
      // Only check leading boundary segments (first 6) against previous chunk's tail
      if (i < 6 && tailWindowSize > 0) {
        for (let t = tailStart; t < stitched.length; t++) {
          const existing = stitched[t];
          if (isBoundaryMatch(existing, seg)) {
            // If existing was partial (empty EN or FA) and incoming is complete, upgrade existing
            const existingComplete = Boolean(existing.en.trim() && existing.fa.trim());
            const incomingComplete = Boolean(seg.en.trim() && seg.fa.trim());
            if (!existingComplete && incomingComplete) {
              stitched[t] = {
                ...existing,
                en: seg.en,
                fa: seg.fa,
                confidence: seg.confidence,
                note: seg.note,
              };
            }
            isDuplicate = true;
            break;
          }
        }
      }

      if (!isDuplicate) {
        stitched.push({
          id: createSegmentId(),
          chunkIndex: chunk.index,
          en: seg.en,
          fa: seg.fa,
          confidence: seg.confidence,
          note: seg.note,
        });
      }
    }
  }

  return stitched;
}
