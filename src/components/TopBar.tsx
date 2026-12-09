import React from 'react';
import {
  BookOpen,
  Check,
  Download,
  FolderOpen,
  KeyRound,
  Moon,
  Settings,
  Scissors,
  Sparkles,
  Sun,
  Table2,
  Upload,
} from 'lucide-react';
import type { AlignmentProvider, StepId } from '../types/corpus';

interface TopBarProps {
  activeStep: StepId;
  onSelectStep: (step: StepId) => void;
  projectName: string;
  provider: AlignmentProvider;
  isConfigured: boolean;
  hasChunks: boolean;
  segmentCount: number;
  isSaving: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenProjects: () => void;
  onOpenBookSplitter: () => void;
}

const STEPS: Array<{ id: StepId; number: number; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'upload', number: 1, label: 'Upload & Chunk', icon: Upload },
  { id: 'align', number: 2, label: 'AI Alignment', icon: Sparkles },
  { id: 'proofread', number: 3, label: 'Proofread', icon: Table2 },
  { id: 'export', number: 4, label: 'Export', icon: Download },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeStep,
  onSelectStep,
  projectName,
  provider,
  isConfigured,
  hasChunks,
  segmentCount,
  isSaving,
  theme,
  onToggleTheme,
  onOpenSettings,
  onOpenProjects,
  onOpenBookSplitter,
}) => {
  const unconfiguredLabel = provider === 'gemini' ? 'Set API Key' : 'Configure Ollama';
  const providerBadge =
    provider === 'ollama-llm'
      ? 'Ollama LLM'
      : provider === 'ollama-embed'
      ? 'Ollama Embed'
      : 'EN–FA';
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/90">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* Brand & Project Switcher */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  CorpusBuilder
                </span>
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                  {providerBadge}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isSaving ? 'Saving locally…' : 'Saved in IndexedDB'}
              </p>
            </div>
          </div>

          <div className="hidden h-6 w-px bg-slate-200 dark:bg-slate-800 sm:block" />

          <button
            type="button"
            onClick={onOpenProjects}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800"
            title="Switch or manage saved projects"
          >
            <FolderOpen className="h-3.5 w-3.5 text-indigo-500" />
            <span className="max-w-[160px] truncate">{projectName}</span>
          </button>
        </div>

        {/* Stepper */}
        <nav aria-label="Workflow steps" className="order-3 flex w-full items-center justify-center gap-1 overflow-x-auto pt-1 lg:order-2 lg:w-auto lg:pt-0">
          {STEPS.map((step, idx) => {
            const Icon = step.icon;
            const isActive = activeStep === step.id;
            const isCompleted =
              (step.id === 'upload' && hasChunks) ||
              (step.id === 'align' && segmentCount > 0) ||
              (step.id === 'proofread' && activeStep === 'export' && segmentCount > 0);

            return (
              <React.Fragment key={step.id}>
                <button
                  type="button"
                  onClick={() => onSelectStep(step.id)}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : isCompleted
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {isCompleted && !isActive ? <Check className="h-2.5 w-2.5" /> : step.number}
                  </span>
                  <Icon className="h-3.5 w-3.5" />
                  <span>{step.label}</span>
                  {step.id === 'proofread' && segmentCount > 0 && (
                    <span
                      className={`ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {segmentCount}
                    </span>
                  )}
                </button>
                {idx < STEPS.length - 1 && (
                  <span className="text-xs text-slate-300 dark:text-slate-700">→</span>
                )}
              </React.Fragment>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="order-2 flex items-center gap-2 lg:order-3">
          <button
            type="button"
            onClick={onOpenBookSplitter}
            className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>Split Book</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              isConfigured
                ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-200'
            }`}
          >
            {isConfigured ? (
              <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            ) : (
              <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            )}
            <span>{isConfigured ? 'Settings' : unconfiguredLabel}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle dark or light theme"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </header>
  );
};
