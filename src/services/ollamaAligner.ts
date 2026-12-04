import type {
  AlignedSegment,
  AlignedSegmentDraft,
  ChunkPair,
  ConfidenceLevel,
  EmbeddingBatchJob,
} from '../types/corpus';
import { splitTextIntoSentenceUnits } from '../utils/chunker';
import { createSegmentId } from '../utils/proofreadOps';
import { ALIGNMENT_SYSTEM_INSTRUCTION, type AlignChunkResult } from './geminiAligner';

export const OLLAMA_CONNECTION_ERROR =
  'Could not connect to Ollama. Make sure Ollama is running locally.';

export const EMBED_BATCH_SIZE = 64;

export const OLLAMA_ALIGNMENT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    pairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          en: { type: 'string' },
          fa: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          note: { type: 'string' },
        },
        required: ['en', 'fa', 'confidence'],
      },
    },
  },
  required: ['pairs'],
} as const;

export const OLLAMA_ALIGNMENT_SYSTEM_INSTRUCTION = `${ALIGNMENT_SYSTEM_INSTRUCTION}

Return valid JSON matching { "pairs": [...] } without markdown fences.`;

export interface OllamaModelInfo {
  name: string;
  size?: number;
  modified_at?: string;
}

export function normalizeOllamaBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return '/ollama-api';
  return trimmed.replace(/\/+$/, '');
}

function isConnectionFailure(err: unknown, status?: number): boolean {
  if (status !== undefined && (status === 502 || status === 503 || status === 504)) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|networkerror|econnrefused|connection refused|load failed|fetch/i.test(
    msg
  );
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return '';
    try {
      const json = JSON.parse(text) as { error?: string; message?: string };
      return json.error || json.message || text.slice(0, 200);
    } catch {
      return text.slice(0, 200);
    }
  } catch {
    return '';
  }
}

export async function fetchOllamaModels(
  baseUrl: string,
  signal?: AbortSignal
): Promise<OllamaModelInfo[]> {
  const cleanUrl = normalizeOllamaBaseUrl(baseUrl);
  let res: Response;
  try {
    res = await fetch(`${cleanUrl}/api/tags`, {
      method: 'GET',
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(OLLAMA_CONNECTION_ERROR);
  }

  if (!res.ok) {
    if (isConnectionFailure(null, res.status)) {
      throw new Error(OLLAMA_CONNECTION_ERROR);
    }
    // Vite proxy returns 500 when localhost:11434 is unreachable
    const detail = await readErrorBody(res);
    if (res.status >= 500 && (!detail || /ECONNREFUSED|proxy/i.test(detail))) {
      throw new Error(OLLAMA_CONNECTION_ERROR);
    }
    throw new Error(detail ? `Ollama error (${res.status}): ${detail}` : OLLAMA_CONNECTION_ERROR);
  }

  let data: { models?: Array<{ name?: string; size?: number; modified_at?: string }> };
  try {
    data = (await res.json()) as typeof data;
  } catch {
    throw new Error(OLLAMA_CONNECTION_ERROR);
  }

  if (!Array.isArray(data.models)) {
    return [];
  }

  return data.models
    .filter((m): m is { name: string; size?: number; modified_at?: string } => typeof m?.name === 'string')
    .map((m) => ({
      name: m.name,
      size: m.size,
      modified_at: m.modified_at,
    }));
}

export function parseOllamaAlignmentJsonResponse(rawText: string): AlignedSegmentDraft[] {
  let cleaned = rawText.trim();
  if (!cleaned) {
    throw new Error('Ollama returned an empty response.');
  }

  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(
      `Failed to parse structured JSON from Ollama output: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  let items: unknown;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { pairs?: unknown }).pairs)) {
    items = (parsed as { pairs: unknown[] }).pairs;
  } else {
    throw new Error('Ollama response JSON does not contain a "pairs" array.');
  }

  return (items as unknown[]).map((item, idx) => {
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

export interface AlignOllamaChunkOptions {
  baseUrl: string;
  modelId: string;
  chunk: ChunkPair;
  totalChunks: number;
  signal?: AbortSignal;
}

export async function alignChunkWithOllama(
  options: AlignOllamaChunkOptions
): Promise<AlignChunkResult> {
  const { baseUrl, modelId, chunk, totalChunks, signal } = options;

  if (!modelId.trim()) {
    throw new Error('Ollama LLM model is required. Please select or enter a model in Settings.');
  }

  const cleanUrl = normalizeOllamaBaseUrl(baseUrl);
  const userPrompt = `Chunk ${chunk.index + 1} of ${totalChunks}

=== ENGLISH SOURCE EXCERPT ===
${chunk.enText}

=== PERSIAN TRANSLATION WINDOW (includes ~15% boundary overlap) ===
${chunk.faText}`;

  let res: Response;
  try {
    res = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: modelId.trim(),
        stream: false,
        options: { temperature: 0 },
        format: OLLAMA_ALIGNMENT_RESPONSE_SCHEMA,
        messages: [
          { role: 'system', content: OLLAMA_ALIGNMENT_SYSTEM_INSTRUCTION },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (isConnectionFailure(err)) {
      throw new Error(OLLAMA_CONNECTION_ERROR);
    }
    throw err;
  }

  if (!res.ok) {
    const detail = await readErrorBody(res);
    if (
      isConnectionFailure(null, res.status) ||
      (res.status >= 500 && (!detail || /ECONNREFUSED|proxy/i.test(detail)))
    ) {
      throw new Error(OLLAMA_CONNECTION_ERROR);
    }
    throw new Error(detail ? `Ollama API error (${res.status}): ${detail}` : `Ollama API error (${res.status})`);
  }

  const data = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
    error?: string;
  };

  if (data.error) {
    throw new Error(data.error);
  }

  const content = data.message?.content ?? '';
  const segments = parseOllamaAlignmentJsonResponse(content);

  return {
    segments,
    inputTokens: typeof data.prompt_eval_count === 'number' ? data.prompt_eval_count : undefined,
    outputTokens: typeof data.eval_count === 'number' ? data.eval_count : undefined,
  };
}

// ============================================================================
// Mode B: Ollama Fast Embedding Alignment (/api/embed)
// ============================================================================

export function normalizeVector(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  if (normSq === 0) return vec.slice();
  const invNorm = 1 / Math.sqrt(normSq);
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] * invNorm;
  }
  return out;
}

export function dotProduct(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

export function combineNormalizedVectors(
  v1: ArrayLike<number>,
  v2: ArrayLike<number>,
  w1 = 1,
  w2 = 1
): Float32Array {
  const len = Math.min(v1.length, v2.length);
  const out = new Float32Array(len);
  let normSq = 0;
  for (let i = 0; i < len; i++) {
    const val = v1[i] * w1 + v2[i] * w2;
    out[i] = val;
    normSq += val * val;
  }
  if (normSq > 0) {
    const invNorm = 1 / Math.sqrt(normSq);
    for (let i = 0; i < len; i++) {
      out[i] *= invNorm;
    }
  }
  return out;
}

export function mapSimilarityToConfidence(score: number): ConfidenceLevel {
  if (score >= 0.72) return 'high';
  if (score >= 0.55) return 'medium';
  return 'low';
}

export interface PreparedEmbeddingData {
  enSentences: string[];
  faSentences: string[];
  batches: EmbeddingBatchJob[];
}

export function prepareEmbeddingAlignment(
  enNormalizedText: string,
  faNormalizedText: string,
  batchSize = EMBED_BATCH_SIZE
): PreparedEmbeddingData {
  const enSentences = splitTextIntoSentenceUnits(enNormalizedText, 'en').map((u) => u.text);
  const faSentences = splitTextIntoSentenceUnits(faNormalizedText, 'fa').map((u) => u.text);

  const batches: EmbeddingBatchJob[] = [];
  let index = 0;

  for (let start = 0, sideIdx = 0; start < enSentences.length; start += batchSize, sideIdx++) {
    const end = Math.min(enSentences.length, start + batchSize);
    batches.push({
      index: index++,
      side: 'en',
      sideBatchIndex: sideIdx,
      sentenceStart: start,
      sentenceEnd: end,
      sentenceCount: end - start,
      status: 'pending',
      attempts: 0,
    });
  }

  for (let start = 0, sideIdx = 0; start < faSentences.length; start += batchSize, sideIdx++) {
    const end = Math.min(faSentences.length, start + batchSize);
    batches.push({
      index: index++,
      side: 'fa',
      sideBatchIndex: sideIdx,
      sentenceStart: start,
      sentenceEnd: end,
      sentenceCount: end - start,
      status: 'pending',
      attempts: 0,
    });
  }

  return { enSentences, faSentences, batches };
}

export async function embedSentencesBatch(options: {
  baseUrl: string;
  modelId: string;
  inputs: string[];
  signal?: AbortSignal;
}): Promise<number[][]> {
  const { baseUrl, modelId, inputs, signal } = options;

  if (!modelId.trim()) {
    throw new Error('Ollama embedding model is required. Please configure it in Settings.');
  }
  if (inputs.length === 0) return [];

  const cleanUrl = normalizeOllamaBaseUrl(baseUrl);
  let res: Response;
  try {
    res = await fetch(`${cleanUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: modelId.trim(),
        input: inputs,
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (isConnectionFailure(err)) {
      throw new Error(OLLAMA_CONNECTION_ERROR);
    }
    throw err;
  }

  if (!res.ok) {
    const detail = await readErrorBody(res);
    if (
      isConnectionFailure(null, res.status) ||
      (res.status >= 500 && (!detail || /ECONNREFUSED|proxy/i.test(detail)))
    ) {
      throw new Error(OLLAMA_CONNECTION_ERROR);
    }
    throw new Error(
      detail ? `Ollama embed error (${res.status}): ${detail}` : `Ollama embed error (${res.status})`
    );
  }

  const data = (await res.json()) as { embeddings?: number[][]; error?: string };
  if (data.error) {
    throw new Error(data.error);
  }
  if (!Array.isArray(data.embeddings) || data.embeddings.length !== inputs.length) {
    throw new Error(
      `Expected ${inputs.length} embeddings from Ollama, received ${
        Array.isArray(data.embeddings) ? data.embeddings.length : 0
      }.`
    );
  }

  return data.embeddings.map((vec) => normalizeVector(vec));
}

const SKIP_SCORE = 0.06;
const MERGE_PENALTY = 0.03;

// Backpointer opcodes
const OP_1_TO_1 = 1;
const OP_1_TO_2 = 2;
const OP_2_TO_1 = 3;
const OP_1_TO_0 = 4; // skip EN
const OP_0_TO_1 = 5; // skip FA

/**
 * Monotonic dynamic programming / sliding-window alignment over normalized sentence embeddings.
 * Supports 1-to-1, 1-to-2, 2-to-1, 1-to-0 (skip EN), and 0-to-1 (skip FA) matches.
 */
export function alignSentencesWithDP(
  enSentences: string[],
  enVectors: number[][],
  faSentences: string[],
  faVectors: number[][]
): AlignedSegment[] {
  const N = enSentences.length;
  const M = faSentences.length;

  if (N === 0 && M === 0) return [];
  if (N === 0) {
    return faSentences.map((fa) => ({
      id: createSegmentId(),
      chunkIndex: 0,
      en: '',
      fa,
      confidence: 'low',
      note: '0-to-1 (unmatched)',
    }));
  }
  if (M === 0) {
    return enSentences.map((en) => ({
      id: createSegmentId(),
      chunkIndex: 0,
      en,
      fa: '',
      confidence: 'low',
      note: '1-to-0 (unmatched)',
    }));
  }

  // Convert to Float32Array for fast dot products and precompute adjacent bigram centroids
  const enVecs = enVectors.map((v) => Float32Array.from(normalizeVector(v)));
  const faVecs = faVectors.map((v) => Float32Array.from(normalizeVector(v)));

  const enBigrams: Float32Array[] = new Array(Math.max(0, N - 1));
  for (let i = 0; i < N - 1; i++) {
    enBigrams[i] = combineNormalizedVectors(
      enVecs[i],
      enVecs[i + 1],
      Math.max(1, enSentences[i].length),
      Math.max(1, enSentences[i + 1].length)
    );
  }

  const faBigrams: Float32Array[] = new Array(Math.max(0, M - 1));
  for (let j = 0; j < M - 1; j++) {
    faBigrams[j] = combineNormalizedVectors(
      faVecs[j],
      faVecs[j + 1],
      Math.max(1, faSentences[j].length),
      Math.max(1, faSentences[j + 1].length)
    );
  }

  // Use full matrix for small/medium texts, and sliding-window band for full books
  const halfWindow =
    N <= 120 && M <= 120
      ? Math.max(N, M)
      : Math.max(60, Math.min(120, Math.ceil(Math.max(N, M) * 0.12)));

  const jStart = new Int32Array(N + 1);
  const jEnd = new Int32Array(N + 1);

  jStart[0] = 0;
  jEnd[0] = Math.min(M, halfWindow);

  for (let i = 1; i <= N; i++) {
    const center = Math.round((i / N) * M);
    let start = Math.max(0, center - halfWindow);
    const end = i === N ? M : Math.min(M, center + halfWindow);
    // Guarantee band connectivity with previous row
    if (start > jEnd[i - 1]) {
      start = jEnd[i - 1];
    }
    jStart[i] = start;
    jEnd[i] = Math.max(start, end);
  }
  jEnd[N] = M;

  const dp: Float64Array[] = new Array(N + 1);
  const bp: Uint8Array[] = new Array(N + 1);
  const simStore: Float32Array[] = new Array(N + 1);

  for (let i = 0; i <= N; i++) {
    const width = jEnd[i] - jStart[i] + 1;
    const row = new Float64Array(width);
    row.fill(-Infinity);
    dp[i] = row;
    bp[i] = new Uint8Array(width);
    simStore[i] = new Float32Array(width);
  }

  const getDp = (r: number, c: number): number => {
    if (r < 0 || c < jStart[r] || c > jEnd[r]) return -Infinity;
    return dp[r][c - jStart[r]];
  };

  // Base row (i = 0)
  dp[0][0] = 0;
  for (let j = 1; j <= jEnd[0]; j++) {
    dp[0][j] = dp[0][j - 1] + SKIP_SCORE;
    bp[0][j] = OP_0_TO_1;
    simStore[0][j] = 0;
  }

  for (let i = 1; i <= N; i++) {
    const rowStart = jStart[i];
    const rowEnd = jEnd[i];
    const rowDp = dp[i];
    const rowBp = bp[i];
    const rowSim = simStore[i];

    for (let j = rowStart; j <= rowEnd; j++) {
      let bestScore = -Infinity;
      let bestOp = 0;
      let bestSim = 0;

      // 1-to-0 (skip EN)
      const prev10 = getDp(i - 1, j);
      if (prev10 > -Infinity) {
        const cand = prev10 + SKIP_SCORE;
        if (cand > bestScore) {
          bestScore = cand;
          bestOp = OP_1_TO_0;
          bestSim = 0;
        }
      }

      // 0-to-1 (skip FA)
      if (j >= 1) {
        const prev01 = getDp(i, j - 1);
        if (prev01 > -Infinity) {
          const cand = prev01 + SKIP_SCORE;
          if (cand > bestScore) {
            bestScore = cand;
            bestOp = OP_0_TO_1;
            bestSim = 0;
          }
        }
      }

      // 1-to-1
      if (j >= 1) {
        const prev11 = getDp(i - 1, j - 1);
        if (prev11 > -Infinity) {
          const sim = dotProduct(enVecs[i - 1], faVecs[j - 1]);
          const cand = prev11 + sim;
          if (cand > bestScore) {
            bestScore = cand;
            bestOp = OP_1_TO_1;
            bestSim = sim;
          }
        }
      }

      // 1-to-2 (1 EN -> 2 FA)
      if (j >= 2) {
        const prev12 = getDp(i - 1, j - 2);
        if (prev12 > -Infinity) {
          const sim = dotProduct(enVecs[i - 1], faBigrams[j - 2]);
          const cand = prev12 + sim - MERGE_PENALTY;
          if (cand > bestScore) {
            bestScore = cand;
            bestOp = OP_1_TO_2;
            bestSim = sim;
          }
        }
      }

      // 2-to-1 (2 EN -> 1 FA)
      if (i >= 2 && j >= 1) {
        const prev21 = getDp(i - 2, j - 1);
        if (prev21 > -Infinity) {
          const sim = dotProduct(enBigrams[i - 2], faVecs[j - 1]);
          const cand = prev21 + sim - MERGE_PENALTY;
          if (cand > bestScore) {
            bestScore = cand;
            bestOp = OP_2_TO_1;
            bestSim = sim;
          }
        }
      }

      const offset = j - rowStart;
      rowDp[offset] = bestScore;
      rowBp[offset] = bestOp;
      rowSim[offset] = bestSim;
    }
  }

  // Backtrack from (N, M)
  const reversed: AlignedSegment[] = [];
  let curI = N;
  let curJ = M;

  while (curI > 0 || curJ > 0) {
    const offset = curJ - jStart[curI];
    const op = offset >= 0 && offset < bp[curI].length ? bp[curI][offset] : 0;
    const sim = offset >= 0 && offset < simStore[curI].length ? simStore[curI][offset] : 0;

    if (op === OP_1_TO_1 && curI >= 1 && curJ >= 1) {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: enSentences[curI - 1],
        fa: faSentences[curJ - 1],
        confidence: mapSimilarityToConfidence(sim),
        note: `cos: ${sim.toFixed(2)}`,
      });
      curI -= 1;
      curJ -= 1;
    } else if (op === OP_1_TO_2 && curI >= 1 && curJ >= 2) {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: enSentences[curI - 1],
        fa: `${faSentences[curJ - 2]} ${faSentences[curJ - 1]}`,
        confidence: mapSimilarityToConfidence(sim),
        note: `1-to-2 · cos: ${sim.toFixed(2)}`,
      });
      curI -= 1;
      curJ -= 2;
    } else if (op === OP_2_TO_1 && curI >= 2 && curJ >= 1) {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: `${enSentences[curI - 2]} ${enSentences[curI - 1]}`,
        fa: faSentences[curJ - 1],
        confidence: mapSimilarityToConfidence(sim),
        note: `2-to-1 · cos: ${sim.toFixed(2)}`,
      });
      curI -= 2;
      curJ -= 1;
    } else if (op === OP_1_TO_0 && curI >= 1) {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: enSentences[curI - 1],
        fa: '',
        confidence: 'low',
        note: '1-to-0 (unmatched)',
      });
      curI -= 1;
    } else if (op === OP_0_TO_1 && curJ >= 1) {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: '',
        fa: faSentences[curJ - 1],
        confidence: 'low',
        note: '0-to-1 (unmatched)',
      });
      curJ -= 1;
    } else if (curI > 0) {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: enSentences[curI - 1],
        fa: '',
        confidence: 'low',
        note: '1-to-0 (unmatched)',
      });
      curI -= 1;
    } else {
      reversed.push({
        id: createSegmentId(),
        chunkIndex: 0,
        en: '',
        fa: faSentences[curJ - 1],
        confidence: 'low',
        note: '0-to-1 (unmatched)',
      });
      curJ -= 1;
    }
  }

  return reversed.reverse();
}
