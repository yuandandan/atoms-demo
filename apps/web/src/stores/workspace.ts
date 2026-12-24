import type {
  FileMap,
  MessageStep,
  PreviewErrorInfo,
  SelectedElementInfo,
} from '@atoms-demo/shared';
import { create } from 'zustand';

export type WorkspaceTab = 'preview' | 'code' | 'database';
export type ViewportSize = 'desktop' | 'tablet' | 'mobile';
export type ThemeMode = 'light' | 'dark';

export interface StreamingState {
  active: boolean;
  runId: string | null;
  stage: 'planner' | 'engineer' | null;
  stageLabel: string;
  plannerText: string;
  engineerText: string;
  steps: MessageStep[];
  error: string | null;
  lastUserPrompt: string | null;
}

const INITIAL_STREAMING: StreamingState = {
  active: false,
  runId: null,
  stage: null,
  stageLabel: '',
  plannerText: '',
  engineerText: '',
  steps: [],
  error: null,
  lastUserPrompt: null,
};

function readInitialTheme(): ThemeMode {
  try {
    return localStorage.getItem('atoms_demo_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

interface WorkspaceStore {
  theme: ThemeMode;
  activeTab: WorkspaceTab;
  viewport: ViewportSize;
  files: FileMap;
  dirtyFiles: Set<string>;
  selectedFile: string;
  previewingVersion: number | null;
  selectMode: boolean;
  selectedElement: SelectedElementInfo | null;
  previewErrors: PreviewErrorInfo[];
  streaming: StreamingState;
  previewNonce: number;

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setActiveTab: (tab: WorkspaceTab) => void;
  setViewport: (vp: ViewportSize) => void;
  setFiles: (files: FileMap, resetDirty?: boolean) => void;
  upsertFile: (path: string, content: string, markDirty?: boolean) => void;
  deleteFile: (path: string) => void;
  setSelectedFile: (path: string) => void;
  setPreviewingVersion: (version: number | null) => void;
  setSelectMode: (enabled: boolean) => void;
  setSelectedElement: (el: SelectedElementInfo | null) => void;
  pushPreviewError: (err: PreviewErrorInfo) => void;
  clearPreviewErrors: () => void;
  bumpPreviewNonce: () => void;

  startStreaming: (userPrompt: string) => void;
  setStreamingRunId: (runId: string) => void;
  setStreamingStage: (agent: 'planner' | 'engineer', label: string) => void;
  appendStreamingText: (agent: 'planner' | 'engineer', delta: string) => void;
  addToolStep: (step: MessageStep) => void;
  updateToolStep: (toolCallId: string, status: 'success' | 'error', summary: string) => void;
  setStreamingError: (message: string) => void;
  finishStreaming: () => void;
  resetStreaming: () => void;
}

export const useWorkspaceStore = create<WorkspaceStore>((set) => ({
  theme: readInitialTheme(),
  activeTab: 'preview',
  viewport: 'desktop',
  files: {},
  dirtyFiles: new Set<string>(),
  selectedFile: 'src/App.tsx',
  previewingVersion: null,
  selectMode: false,
  selectedElement: null,
  previewErrors: [],
  streaming: { ...INITIAL_STREAMING },
  previewNonce: 0,

  setTheme: (theme) => {
    try {
      localStorage.setItem('atoms_demo_theme', theme);
      document.documentElement.setAttribute('data-theme', theme);
    } catch {
      // ignore storage errors
    }
    set({ theme });
  },

  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('atoms_demo_theme', next);
        document.documentElement.setAttribute('data-theme', next);
      } catch {
        // ignore
      }
      return { theme: next };
    }),

  setActiveTab: (activeTab) => set({ activeTab }),
  setViewport: (viewport) => set({ viewport }),

  setFiles: (files, resetDirty = true) =>
    set((state) => {
      const nextSelected =
        files[state.selectedFile] !== undefined
          ? state.selectedFile
          : files['src/App.tsx'] !== undefined
            ? 'src/App.tsx'
            : Object.keys(files)[0] || 'src/App.tsx';
      return {
        files: { ...files },
        selectedFile: nextSelected,
        dirtyFiles: resetDirty ? new Set<string>() : state.dirtyFiles,
      };
    }),

  upsertFile: (path, content, markDirty = false) =>
    set((state) => {
      const nextDirty = new Set(state.dirtyFiles);
      if (markDirty) nextDirty.add(path);
      return {
        files: { ...state.files, [path]: content },
        dirtyFiles: nextDirty,
      };
    }),

  deleteFile: (path) =>
    set((state) => {
      const next = { ...state.files };
      delete next[path];
      const nextDirty = new Set(state.dirtyFiles);
      nextDirty.delete(path);
      return {
        files: next,
        dirtyFiles: nextDirty,
        selectedFile: state.selectedFile === path ? 'src/App.tsx' : state.selectedFile,
      };
    }),

  setSelectedFile: (selectedFile) => set({ selectedFile }),
  setPreviewingVersion: (previewingVersion) => set({ previewingVersion }),
  setSelectMode: (selectMode) => set({ selectMode }),
  setSelectedElement: (selectedElement) => set({ selectedElement }),

  pushPreviewError: (err) =>
    set((state) => {
      const duplicate = state.previewErrors.some(
        (e) => e.message === err.message && e.source === err.source,
      );
      if (duplicate) return state;
      return {
        previewErrors: [...state.previewErrors.slice(-4), err],
      };
    }),

  clearPreviewErrors: () => set({ previewErrors: [] }),
  bumpPreviewNonce: () => set((state) => ({ previewNonce: state.previewNonce + 1 })),

  startStreaming: (userPrompt) =>
    set({
      streaming: {
        ...INITIAL_STREAMING,
        active: true,
        stageLabel: '正在连接智能体引擎...',
        lastUserPrompt: userPrompt,
      },
    }),

  setStreamingRunId: (runId) =>
    set((state) => ({
      streaming: { ...state.streaming, runId },
    })),

  setStreamingStage: (agent, label) =>
    set((state) => ({
      streaming: { ...state.streaming, stage: agent, stageLabel: label },
    })),

  appendStreamingText: (agent, delta) =>
    set((state) => ({
      streaming:
        agent === 'planner'
          ? { ...state.streaming, plannerText: state.streaming.plannerText + delta }
          : { ...state.streaming, engineerText: state.streaming.engineerText + delta },
    })),

  addToolStep: (step) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        steps: [...state.streaming.steps, step],
      },
    })),

  updateToolStep: (toolCallId, status, summary) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        steps: state.streaming.steps.map((s) =>
          s.toolCallId === toolCallId ? { ...s, status, summary } : s,
        ),
      },
    })),

  setStreamingError: (message) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        active: false,
        error: message,
      },
    })),

  finishStreaming: () =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        active: false,
      },
    })),

  resetStreaming: () => set({ streaming: { ...INITIAL_STREAMING } }),
}));
