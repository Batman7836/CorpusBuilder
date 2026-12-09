export type StepId = 'upload' | 'align' | 'proofread' | 'export';

export type AlignmentProvider = 'gemini' | 'ollama-llm' | 'ollama-embed';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type ThinkingLevelOption = 'LOW' | 'MEDIUM';

export type ModelPreset = 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen' | 'custom';

export interface AppSettings {
  provider: AlignmentProvider;
  apiKey: string;
  modelPreset: ModelPreset;
  customModelId: string;
  thinkingLevel: ThinkingLevelOption;
  ollamaBaseUrl: string;
  ollamaLlmModel: string;
  ollamaEmbedModel: string;
  geminiRateLimitPacingEnabled: boolean;
  geminiMaxRequestsPerMinute: number;
  geminiMaxTokensPerMinute: number;
  geminiMinDelaySeconds: number;
  geminiAutoCalculateDelay: boolean;
  concurrency: number; // 1-3
  domain: string;
  sourceTitle: string;
  theme: 'light' | 'dark';
}

export interface TextWarning {
  id: string;
  severity: 'warning' | 'error';
  title: string;
  detail: string;
}

export interface NormalizationStats {
  arabicYaReplaced: number;
  arabicKafReplaced: number;
  presentationFormsNormalized: number;
  pageNumbersRemoved: number;
  runningHeadersRemoved: number;
  hyphenationsFixed: number;
  zwnjPreserved: number;
}

export interface SourceDocument {
  fileName: string;
  fileType: 'pdf' | 'epub' | 'txt';
  fileSize: number;
  pageCount?: number;
  rawText: string;
  normalizedText: string;
  wordCount: number;
  charCount: number;
  warnings: TextWarning[];
  stats: NormalizationStats;
}

export type ChunkStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface AlignedSegmentDraft {
  en: string;
  fa: string;
  confidence: ConfidenceLevel;
  note?: string;
}

export interface AlignedSegment extends AlignedSegmentDraft {
  id: string;
  chunkIndex: number;
  chapterId?: string;
  chapterTitle?: string;
}

export interface ChunkPair {
  index: number;
  enText: string;
  faText: string;
  enWordCount: number;
  faWordCount: number;
  enStartRatio: number;
  enEndRatio: number;
  faStartRatio: number;
  faEndRatio: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  status: ChunkStatus;
  error?: string;
  attempts: number;
  segments?: AlignedSegmentDraft[];
  actualInputTokens?: number;
  actualOutputTokens?: number;
}

export interface EmbeddingBatchJob {
  index: number;
  side: 'en' | 'fa';
  sideBatchIndex: number;
  sentenceStart: number;
  sentenceEnd: number;
  sentenceCount: number;
  status: ChunkStatus;
  error?: string;
  attempts: number;
}

export interface CostEstimate {
  chunkCount: number;
  totalEnWords: number;
  totalFaWords: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedInputCostUsd: number;
  estimatedOutputCostUsd: number;
  estimatedTotalCostUsd: number;
  modelId: string;
  isExactModelPricing: boolean;
}

export interface CorpusProject {
  id: string;
  name: string;
  domain: string;
  sourceTitle: string;
  createdAt: number;
  updatedAt: number;
  activeStep: StepId;
  targetWordsPerChunk: number;
  overlapRatio: number; // default 0.15
  enDoc: SourceDocument | null;
  faDoc: SourceDocument | null;
  chunks: ChunkPair[];
  segments: AlignedSegment[];
}

export interface Project {
  id: string;
  title: string;
  domain: string;
  sourceMetadata: string;
  createdAt: number;
  updatedAt: number;
}

export type ChapterStatus = 'draft' | 'aligning' | 'aligned' | 'proofread' | 'error';

export interface Chapter {
  id: string;
  projectId: string;
  order: number;
  title: string;
  enFileName: string;
  faFileName: string;
  status: ChapterStatus;
  segments: AlignedSegment[];
  updatedAt: number;
  enDoc?: SourceDocument | null;
  faDoc?: SourceDocument | null;
  chunks?: ChunkPair[];
  targetWordsPerChunk?: number;
  overlapRatio?: number;
  activeStep?: StepId;
  sourceBookFileName?: string;
  sourceLanguage?: 'en' | 'fa';
  textDirection?: 'ltr' | 'rtl';
  sourceChapterNumber?: number;
}

export type MergeMode = 'both' | 'en' | 'fa';
export type ShiftDirection = 'up' | 'down';
export type LanguageSide = 'en' | 'fa';
export type ConfidenceFilter = 'all' | 'low_or_empty' | 'high' | 'medium' | 'low' | 'empty';
