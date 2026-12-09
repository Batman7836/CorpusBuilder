import React, { useRef, useState } from 'react';
import { BookOpen, Download, FileUp, FolderOpen, Pencil, Plus, Scissors, Trash2 } from 'lucide-react';
import type { Chapter, Project } from '../types/corpus';
import { deleteProject as removeProject, getProjectBackup, importProjectBackup, saveProject } from '../services/db';

interface ProjectsDashboardProps {
  projects: Project[];
  chaptersByProject: Record<string, Chapter[]>;
  onOpenProject: (project: Project) => void;
  onCreateProject: (title: string, domain: string, sourceMetadata: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenBookSplitter: () => void;
}

const fieldClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const buttonClass =
  'inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition';

export const ProjectsDashboard: React.FC<ProjectsDashboardProps> = ({
  projects,
  chaptersByProject,
  onOpenProject,
  onCreateProject,
  onRefresh,
  onOpenBookSplitter,
}) => {
  const [dialog, setDialog] = useState<'new' | 'edit' | null>(null);
  const [editing, setEditing] = useState<Project | null>(null);
  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState('Literature');
  const [sourceMetadata, setSourceMetadata] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const openNew = () => {
    setEditing(null);
    setTitle('');
    setDomain('Literature');
    setSourceMetadata('');
    setDialog('new');
  };

  const openEdit = (project: Project) => {
    setEditing(project);
    setTitle(project.title);
    setDomain(project.domain);
    setSourceMetadata(project.sourceMetadata);
    setDialog('edit');
  };

  const submitMetadata = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      if (dialog === 'new') {
        await onCreateProject(title, domain, sourceMetadata);
      } else if (editing) {
        await saveProject({
          ...editing,
          title: title.trim(),
          domain: domain.trim() || 'General',
          sourceMetadata: sourceMetadata.trim(),
        });
        await onRefresh();
      }
      setDialog(null);
    } catch (error) {
      window.alert(`Could not save project: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const exportBackup = async (project: Project) => {
    try {
      const backup = await getProjectBackup(project.id);
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${project.title.trim().replace(/[^\w-]+/g, '_') || 'project'}_backup.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      window.alert(`Could not export backup: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const importBackup = async (file?: File) => {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      await importProjectBackup(parsed);
      await onRefresh();
    } catch (error) {
      window.alert(`Could not import backup: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const deleteProject = async (project: Project) => {
    if (!window.confirm(`Delete "${project.title}" and all of its chapters? This cannot be undone.`)) {
      return;
    }
    try {
      await removeProject(project.id);
      await onRefresh();
    } catch (error) {
      window.alert(`Could not delete project: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <main className="mx-auto min-h-[calc(100vh-64px)] max-w-7xl px-4 py-10 sm:px-8">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-3 flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
            <BookOpen className="h-5 w-5" />
            <span className="text-sm font-bold tracking-wide">CORPUSBUILDER</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Your Projects</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Build and proofread bilingual books one chapter at a time.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => void importBackup(event.target.files?.[0])}
          />
          <button
            type="button"
            onClick={onOpenBookSplitter}
            className={`${buttonClass} border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300`}
          >
            <Scissors className="h-4 w-4" /> Split Book PDF
          </button>
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className={`${buttonClass} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200`}
          >
            <FileUp className="h-4 w-4" /> Import Project Backup (.json)
          </button>
          <button
            type="button"
            onClick={openNew}
            className={`${buttonClass} bg-indigo-600 px-4 text-white hover:bg-indigo-700`}
          >
            <Plus className="h-4 w-4" /> New Project
          </button>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-20 text-center dark:border-slate-700 dark:bg-slate-900/50">
          <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
          <h2 className="mt-4 text-lg font-semibold">Start your first book project</h2>
          <p className="mt-1 text-sm text-slate-500">Create a project, then add its first section.</p>
          <button onClick={openNew} className={`${buttonClass} mt-5 bg-indigo-600 text-white`}>
            <Plus className="h-4 w-4" /> New Project
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((project) => {
            const chapters = chaptersByProject[project.id] ?? [];
            const proofread = chapters.filter((chapter) => chapter.status === 'proofread').length;
            const segmentCount = chapters.reduce((total, chapter) => total + chapter.segments.length, 0);
            return (
              <article
                key={project.id}
                className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold">{project.title}</h2>
                    <span className="mt-2 inline-flex rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                      {project.domain}
                    </span>
                  </div>
                  <button
                    type="button"
                    title="Edit project metadata"
                    onClick={() => openEdit(project)}
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </div>
                {project.sourceMetadata && (
                  <p className="mt-3 line-clamp-2 text-xs text-slate-500">{project.sourceMetadata}</p>
                )}
                <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                    <div className="font-semibold">{proofread} / {chapters.length} Proofread</div>
                    <div className="mt-1 text-slate-500">Chapters</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                    <div className="font-semibold">{segmentCount.toLocaleString()}</div>
                    <div className="mt-1 text-slate-500">Aligned segments</div>
                  </div>
                </div>
                <p className="mt-3 text-[11px] text-slate-500">
                  Updated {new Date(project.updatedAt).toLocaleDateString()}
                </p>
                <div className="mt-auto flex flex-wrap gap-2 pt-5">
                  <button
                    type="button"
                    onClick={() => onOpenProject(project)}
                    className={`${buttonClass} flex-1 bg-indigo-600 text-white hover:bg-indigo-700`}
                  >
                    <FolderOpen className="h-4 w-4" /> Open Project
                  </button>
                  <button
                    type="button"
                    onClick={() => void exportBackup(project)}
                    title="Export Project Backup (.json)"
                    className={`${buttonClass} border border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`}
                  >
                    <Download className="h-4 w-4" /> Export Project Backup (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteProject(project)}
                    title="Delete project"
                    className="rounded-xl px-3 py-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={(event) => void submitMetadata(event)} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900">
            <h2 className="text-lg font-semibold">{dialog === 'new' ? 'Create Project' : 'Edit Project Metadata'}</h2>
            <label className="block space-y-1.5 text-xs font-medium">
              Title
              <input autoFocus required value={title} onChange={(event) => setTitle(event.target.value)} className={fieldClass} placeholder="The Story of Civilization Volume I" />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Domain
              <input value={domain} onChange={(event) => setDomain(event.target.value)} className={fieldClass} placeholder="History" />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Source / Translator Notes (optional)
              <textarea value={sourceMetadata} onChange={(event) => setSourceMetadata(event.target.value)} className={`${fieldClass} min-h-20 resize-y`} placeholder="Author, edition, translator…" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDialog(null)} className={`${buttonClass} text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800`}>Cancel</button>
              <button disabled={busy || !title.trim()} className={`${buttonClass} bg-indigo-600 text-white disabled:opacity-50`}>
                {dialog === 'new' ? 'Create Project' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
};
