import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AppSettings, Chapter, CorpusProject, Project } from '../types/corpus';

const SETTINGS_STORAGE_KEY = 'corpusbuilder_settings_v1';
const ACTIVE_PROJECT_KEY = 'corpusbuilder_active_project_v1';
const DB_NAME = 'corpusbuilder-db';
const DB_VERSION = 2;

interface CorpusDBSchema extends DBSchema {
  projects: {
    key: string;
    value: Project;
    indexes: { 'by-updated': number };
  };
  chapters: {
    key: string;
    value: Chapter;
    indexes: { 'by-project': string };
  };
}

let dbPromise: Promise<IDBPDatabase<CorpusDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<CorpusDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<CorpusDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, transaction) {
        if (!db.objectStoreNames.contains('projects')) {
          const store = db.createObjectStore('projects', { keyPath: 'id' });
          store.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('chapters')) {
          const store = db.createObjectStore('chapters', { keyPath: 'id' });
          store.createIndex('by-project', 'projectId');
        }

        if (oldVersion < 2) {
          const legacyProjects = transaction.objectStore('projects');
          const chapters = transaction.objectStore('chapters');
          void legacyProjects.openCursor().then(async (cursor) => {
            while (cursor) {
              const legacy = cursor.value as unknown as CorpusProject;
              const project: Project = {
                id: legacy.id,
                title: legacy.name,
                domain: legacy.domain,
                sourceMetadata: legacy.sourceTitle,
                createdAt: legacy.createdAt,
                updatedAt: legacy.updatedAt,
              };
              const chapter: Chapter = {
                id: `${legacy.id}_chapter_1`,
                projectId: legacy.id,
                order: 0,
                title: legacy.enDoc?.fileName
                  ? legacy.enDoc.fileName.replace(/\.[^.]+$/, '')
                  : 'Imported Chapter',
                enFileName: legacy.enDoc?.fileName ?? '',
                faFileName: legacy.faDoc?.fileName ?? '',
                status: legacy.segments.length ? 'aligned' : 'draft',
                segments: legacy.segments,
                updatedAt: legacy.updatedAt,
                enDoc: legacy.enDoc,
                faDoc: legacy.faDoc,
                chunks: legacy.chunks,
                targetWordsPerChunk: legacy.targetWordsPerChunk,
                overlapRatio: legacy.overlapRatio,
                activeStep: legacy.activeStep,
              };
              await cursor.update(project);
              await chapters.put(chapter);
              cursor = await cursor.continue();
            }
          });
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

export function supportsThinkingLevel(modelId: string): boolean {
  const normalizedModelId = modelId.trim().toLowerCase();
  return Boolean(normalizedModelId) && !normalizedModelId.includes('gemma');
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

function createId(prefix: string): string {
  const now = Date.now();
  return (
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${prefix}_${now}_${Math.random().toString(36).slice(2, 8)}`
  );
}

export function createProject(title: string, domain: string, sourceMetadata = ''): Project {
  const now = Date.now();
  return {
    id: createId('proj'),
    title: title.trim(),
    domain,
    sourceMetadata: sourceMetadata.trim(),
    createdAt: now,
    updatedAt: now,
  };
}

export function createChapter(projectId: string, order: number, title = 'New Section'): Chapter {
  return {
    id: createId('chapter'),
    projectId,
    order,
    title,
    enFileName: '',
    faFileName: '',
    status: 'draft',
    segments: [],
    updatedAt: Date.now(),
    enDoc: null,
    faDoc: null,
    chunks: [],
    targetWordsPerChunk: 1600,
    overlapRatio: 0.15,
    activeStep: 'upload',
  };
}

export async function listProjects(): Promise<Project[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('projects', 'by-updated');
  return all.reverse();
}

export async function getProject(id: string): Promise<Project | undefined> {
  const db = await getDb();
  return db.get('projects', id);
}

export async function saveProject(project: Project): Promise<void> {
  const db = await getDb();
  await db.put('projects', {
    ...project,
    updatedAt: Date.now(),
  });
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'chapters'], 'readwrite');
  const projectChapters = await tx.objectStore('chapters').index('by-project').getAllKeys(id);
  await Promise.all([
    ...projectChapters.map((chapterId) => tx.objectStore('chapters').delete(chapterId)),
    tx.objectStore('projects').delete(id),
    tx.done,
  ]);
}

export async function listChapters(projectId: string): Promise<Chapter[]> {
  const db = await getDb();
  return (await db.getAllFromIndex('chapters', 'by-project', projectId)).sort(
    (a, b) => a.order - b.order
  );
}

export async function saveChapter(chapter: Chapter): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const tx = db.transaction(['projects', 'chapters'], 'readwrite');
  const project = await tx.objectStore('projects').get(chapter.projectId);
  if (!project) throw new Error('Cannot save a chapter whose project does not exist.');
  await Promise.all([
    tx.objectStore('chapters').put({ ...chapter, updatedAt: now }),
    tx.objectStore('projects').put({ ...project, updatedAt: now }),
    tx.done,
  ]);
}

export async function deleteChapter(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'chapters'], 'readwrite');
  const chapter = await tx.objectStore('chapters').get(id);
  if (chapter) {
    const project = await tx.objectStore('projects').get(chapter.projectId);
    if (project) {
      await tx.objectStore('projects').put({ ...project, updatedAt: Date.now() });
    }
  }
  await Promise.all([tx.objectStore('chapters').delete(id), tx.done]);
}

export interface ProjectBackup {
  format: 'CorpusBuilder Project Backup';
  version: 1;
  project: Project;
  chapters: Chapter[];
}

export async function getProjectBackup(projectId: string): Promise<ProjectBackup> {
  const project = await getProject(projectId);
  if (!project) throw new Error('Project not found.');
  return {
    format: 'CorpusBuilder Project Backup',
    version: 1,
    project,
    chapters: await listChapters(projectId),
  };
}

export async function importProjectBackup(value: unknown): Promise<Project> {
  if (!value || typeof value !== 'object') throw new Error('Invalid project backup file.');
  const backup = value as Partial<ProjectBackup>;
  if (
    backup.format !== 'CorpusBuilder Project Backup' ||
    backup.version !== 1 ||
    !backup.project ||
    !Array.isArray(backup.chapters)
  ) {
    throw new Error('Unsupported or invalid project backup file.');
  }
  const source = backup.project;
  if (
    typeof source.title !== 'string' ||
    typeof source.domain !== 'string' ||
    typeof source.sourceMetadata !== 'string' ||
    !backup.chapters.every(
      (chapter) =>
        chapter &&
        typeof chapter.title === 'string' &&
        Array.isArray(chapter.segments) &&
        ['draft', 'aligning', 'aligned', 'proofread', 'error'].includes(chapter.status)
    )
  ) {
    throw new Error('Project backup contains invalid project or chapter data.');
  }

  const db = await getDb();
  const projectId = createId('proj');
  const now = Date.now();
  const project: Project = {
    id: projectId,
    title: source.title,
    domain: source.domain,
    sourceMetadata: source.sourceMetadata,
    createdAt: now,
    updatedAt: now,
  };
  const chapters = backup.chapters.map((chapter, index) => ({
    ...chapter,
    id: createId('chapter'),
    projectId,
    order: Number.isFinite(chapter.order) ? chapter.order : index,
    updatedAt: now,
  }));
  const tx = db.transaction(['projects', 'chapters'], 'readwrite');
  await Promise.all([
    tx.objectStore('projects').put(project),
    ...chapters.map((chapter) => tx.objectStore('chapters').put(chapter)),
    tx.done,
  ]);
  return project;
}
