import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AppSettings, CorpusProject } from '../types/corpus';

const SETTINGS_STORAGE_KEY = 'corpusbuilder_settings_v1';
const ACTIVE_PROJECT_KEY = 'corpusbuilder_active_project_v1';
const DB_NAME = 'corpusbuilder-db';
const DB_VERSION = 1;

interface CorpusDBSchema extends DBSchema {
  projects: {
    key: string;
    value: CorpusProject;
    indexes: { 'by-updated': number };
  };
}

let dbPromise: Promise<IDBPDatabase<CorpusDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<CorpusDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<CorpusDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          const store = db.createObjectStore('projects', { keyPath: 'id' });
          store.createIndex('by-updated', 'updatedAt');
        }
      },
    });
  }
  return dbPromise;
}

export const DEFAULT_OLLAMA_BASE_URL = '/ollama-api';
export const DEFAULT_OLLAMA_EMBED_MODEL = 'aligh4699/heydariAI-persian-embeddings';

export const DEFAULT_SETTINGS: AppSettings = {
  provider: 'gemini',
  apiKey: '',
  modelPreset: 'gemini-3.5-flash-lite',
  customModelId: '',
  thinkingLevel: 'LOW',
  ollamaBaseUrl: DEFAULT_OLLAMA_BASE_URL,
  ollamaLlmModel: '',
  ollamaEmbedModel: DEFAULT_OLLAMA_EMBED_MODEL,
  geminiRateLimitPacingEnabled: true,
  geminiMaxRequestsPerMinute: 12,
  geminiMaxTokensPerMinute: 200_000,
  geminiMinDelaySeconds: 4.5,
  geminiAutoCalculateDelay: false,
  concurrency: 2,
  domain: 'Literature',
  sourceTitle: 'Untitled Book',
  theme: 'light',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const provider =
      parsed.provider === 'ollama-llm' || parsed.provider === 'ollama-embed'
        ? parsed.provider
        : 'gemini';
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      provider,
      ollamaBaseUrl: parsed.ollamaBaseUrl?.trim() || DEFAULT_OLLAMA_BASE_URL,
      ollamaEmbedModel: parsed.ollamaEmbedModel ?? DEFAULT_OLLAMA_EMBED_MODEL,
      ollamaLlmModel: parsed.ollamaLlmModel ?? '',
      geminiRateLimitPacingEnabled: parsed.geminiRateLimitPacingEnabled ?? true,
      geminiMaxRequestsPerMinute: Math.max(
        1,
        Math.floor(Number(parsed.geminiMaxRequestsPerMinute) || 12)
      ),
      geminiMaxTokensPerMinute: Math.max(
        1,
        Math.floor(Number(parsed.geminiMaxTokensPerMinute) || 200_000)
      ),
      geminiMinDelaySeconds: Math.max(
        0,
        Number(parsed.geminiMinDelaySeconds ?? 4.5)
      ),
      geminiAutoCalculateDelay: parsed.geminiAutoCalculateDelay ?? false,
      concurrency: Math.max(1, Math.min(3, Number(parsed.concurrency) || 2)),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota issues
  }
}

export function getResolvedModelId(settings: AppSettings): string {
  if (settings.provider === 'ollama-llm') {
    return settings.ollamaLlmModel.trim();
  }
  if (settings.provider === 'ollama-embed') {
    return settings.ollamaEmbedModel.trim() || DEFAULT_OLLAMA_EMBED_MODEL;
  }
  if (settings.modelPreset === 'custom') {
    return settings.customModelId.trim() || 'gemini-3.5-flash-lite';
  }
  return settings.modelPreset;
}

export function isProviderConfigured(settings: AppSettings): boolean {
  if (settings.provider === 'ollama-llm') {
    return Boolean(settings.ollamaBaseUrl.trim() && settings.ollamaLlmModel.trim());
  }
  if (settings.provider === 'ollama-embed') {
    return Boolean(settings.ollamaBaseUrl.trim() && settings.ollamaEmbedModel.trim());
  }
  return Boolean(settings.apiKey.trim());
}

export function getActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setActiveProjectId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
  } catch {
    // Ignore
  }
}

export function createNewProject(
  name = 'New Bilingual Corpus',
  domain = 'Literature',
  sourceTitle = 'Untitled Book'
): CorpusProject {
  const now = Date.now();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `proj_${now}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    name,
    domain,
    sourceTitle,
    createdAt: now,
    updatedAt: now,
    activeStep: 'upload',
    targetWordsPerChunk: 1600,
    overlapRatio: 0.15,
    enDoc: null,
    faDoc: null,
    chunks: [],
    segments: [],
  };
}

export async function listProjects(): Promise<CorpusProject[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('projects', 'by-updated');
  return all.reverse();
}

export async function getProject(id: string): Promise<CorpusProject | undefined> {
  const db = await getDb();
  return db.get('projects', id);
}

export async function saveProject(project: CorpusProject): Promise<void> {
  const db = await getDb();
  await db.put('projects', {
    ...project,
    updatedAt: Date.now(),
  });
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('projects', id);
}
