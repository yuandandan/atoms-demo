import {
  type ChatAttachment,
  type FileMap,
  type MessageStep,
  type PreviewErrorInfo,
  REASONING_EFFORTS,
  type ReasoningEffort,
  type SandboxMode,
  type SelectedElementInfo,
  type SystemConfigInfo,
  type ToolStepDetail,
} from '@atoms-demo/shared';
import { create } from 'zustand';

export type WorkspaceTab = 'preview' | 'code' | 'database' | 'terminal';
export type ViewportSize = 'desktop' | 'tablet' | 'mobile';
export type ThemeMode = 'light' | 'dark';

export interface StreamingState {
  active: boolean;
  runId: string | null;
  model: string | null;
  startedAt: number | null;
  userMessageCreatedAt: string | null;
  stage: 'planner' | 'engineer' | null;
  stageLabel: string;
  plannerText: string;
  engineerText: string;
  steps: MessageStep[];
  error: string | null;
  lastUserPrompt: string | null;
  lastUserAttachments: ChatAttachment[];
}

const INITIAL_STREAMING: StreamingState = {
  active: false,
  runId: null,
  model: null,
  startedAt: null,
  userMessageCreatedAt: null,
  stage: null,
  stageLabel: '',
  plannerText: '',
  engineerText: '',
  steps: [],
  error: null,
  lastUserPrompt: null,
  lastUserAttachments: [],
};

const REASONING_EFFORT_STORAGE_KEY = 'atoms_demo_reasoning_effort';
const SANDBOX_MODE_STORAGE_KEY = 'atoms_demo_sandbox_mode';

function readStoredSandboxMode(): SandboxMode {
  try {
    return localStorage.getItem(SANDBOX_MODE_STORAGE_KEY) === 'container' ? 'container' : 'browser';
  } catch {
    return 'browser';
  }
}

function readInitialTheme(): ThemeMode {
  try {
    return localStorage.getItem('atoms_demo_theme') === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readStoredReasoningEffort(): ReasoningEffort | null {
  try {
    const raw = localStorage.getItem(REASONING_EFFORT_STORAGE_KEY);
    if (raw && (REASONING_EFFORTS as readonly string[]).includes(raw)) {
      return raw as ReasoningEffort;
    }
    return null;
  } catch {
    return null;
  }
}

function finalizeRunningNonToolSteps(steps: MessageStep[]): MessageStep[] {
  return steps.map((s) =>
    (s.type === 'thinking' || s.type === 'plan') && s.status === 'running'
      ? { ...s, status: 'success' as const }
      : s,
  );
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
  systemConfig: SystemConfigInfo | null;
  reasoningEffort: ReasoningEffort;
  preferredSandboxMode: SandboxMode;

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
  setSystemConfig: (config: SystemConfigInfo) => void;
  setReasoningEffort: (effort: ReasoningEffort) => void;
  setPreferredSandboxMode: (mode: SandboxMode) => void;

  startStreaming: (userPrompt: string, attachments?: ChatAttachment[]) => void;
  setStreamingRunMeta: (runId: string, model?: string, startedAt?: string) => void;
  setStreamingStage: (agent: 'planner' | 'engineer', label: string) => void;
  appendReasoningDelta: (agent: 'planner' | 'engineer', stepId: string, delta: string) => void;
  appendStreamingText: (agent: 'planner' | 'engineer', delta: string) => void;
  addCompactionStep: (step: MessageStep) => void;
  addToolStep: (step: MessageStep) => void;
  updateToolStep: (
    toolCallId: string,
    patch: {
      status: 'success' | 'error';
      summary: string;
      durationMs?: number;
      detail?: ToolStepDetail;
    },
  ) => void;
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
  systemConfig: null,
  reasoningEffort: readStoredReasoningEffort() ?? 'high',
  preferredSandboxMode: readStoredSandboxMode(),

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
  setSystemConfig: (systemConfig) =>
    set((state) => {
      const stored = readStoredReasoningEffort();
      const nextSandboxMode = systemConfig.containerSandboxAvailable
        ? state.preferredSandboxMode
        : 'browser';
      return {
        systemConfig,
        reasoningEffort: stored ?? systemConfig.defaultReasoningEffort ?? state.reasoningEffort,
        preferredSandboxMode: nextSandboxMode,
      };
    }),

  setReasoningEffort: (reasoningEffort) => {
    try {
      localStorage.setItem(REASONING_EFFORT_STORAGE_KEY, reasoningEffort);
    } catch {
      // ignore storage errors
    }
    set({ reasoningEffort });
  },

  setPreferredSandboxMode: (preferredSandboxMode) => {
    try {
      localStorage.setItem(SANDBOX_MODE_STORAGE_KEY, preferredSandboxMode);
    } catch {
      // ignore storage errors
    }
    set({ preferredSandboxMode });
  },

  startStreaming: (userPrompt, attachments = []) => {
    const now = Date.now();
    set({
      streaming: {
        ...INITIAL_STREAMING,
        active: true,
        startedAt: now,
        userMessageCreatedAt: new Date(now).toISOString(),
        stageLabel: '正在连接智能体引擎...',
        lastUserPrompt: userPrompt,
        lastUserAttachments: attachments,
      },
    });
  },

  setStreamingRunMeta: (runId, model, startedAt) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        runId,
        model: model ?? state.streaming.model,
        startedAt: startedAt
          ? Date.parse(startedAt) || state.streaming.startedAt
          : state.streaming.startedAt,
      },
    })),

  setStreamingStage: (agent, label) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        stage: agent,
        stageLabel: label,
        steps:
          agent === 'engineer'
            ? finalizeRunningNonToolSteps(state.streaming.steps)
            : state.streaming.steps,
      },
    })),

  appendReasoningDelta: (agent, stepId, delta) =>
    set((state) => {
      const idx = state.streaming.steps.findIndex((s) => s.id === stepId);
      if (idx === -1) {
        return {
          streaming: {
            ...state.streaming,
            steps: [
              ...state.streaming.steps,
              {
                id: stepId,
                type: 'thinking',
                agent,
                label: '思考',
                content: delta,
                status: 'running',
              },
            ],
          },
        };
      }
      const nextSteps = [...state.streaming.steps];
      nextSteps[idx] = {
        ...nextSteps[idx]!,
        content: (nextSteps[idx]!.content ?? '') + delta,
      };
      return {
        streaming: {
          ...state.streaming,
          steps: nextSteps,
        },
      };
    }),

  appendStreamingText: (agent, delta) =>
    set((state) => {
      if (agent === 'planner') {
        const planIdx = state.streaming.steps.findIndex((s) => s.type === 'plan');
        const nextSteps = state.streaming.steps.map((s) =>
          s.type === 'thinking' && s.status === 'running'
            ? { ...s, status: 'success' as const }
            : s,
        );
        if (planIdx === -1) {
          nextSteps.push({
            id: 'live_plan_step',
            type: 'plan',
            agent: 'planner',
            label: '架构规划',
            content: delta,
            status: 'running',
          });
        } else {
          nextSteps[planIdx] = {
            ...nextSteps[planIdx]!,
            content: (nextSteps[planIdx]!.content ?? '') + delta,
          };
        }
        return {
          streaming: {
            ...state.streaming,
            plannerText: state.streaming.plannerText + delta,
            steps: nextSteps,
          },
        };
      }

      return {
        streaming: {
          ...state.streaming,
          engineerText: state.streaming.engineerText + delta,
          steps: finalizeRunningNonToolSteps(state.streaming.steps),
        },
      };
    }),

  addCompactionStep: (step) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        steps: [...state.streaming.steps, step],
      },
    })),

  addToolStep: (step) =>
    set((state) => {
      const baseSteps = finalizeRunningNonToolSteps(state.streaming.steps);
      const pendingNarration = state.streaming.engineerText.trim();
      const nextSteps = pendingNarration
        ? [
            ...baseSteps,
            {
              id: `note_${step.id}`,
              type: 'thinking' as const,
              agent: 'engineer' as const,
              label: '思考',
              content: pendingNarration,
              status: 'success' as const,
            },
            step,
          ]
        : [...baseSteps, step];
      return {
        streaming: {
          ...state.streaming,
          engineerText: '',
          steps: nextSteps,
        },
      };
    }),

  updateToolStep: (toolCallId, patch) =>
    set((state) => ({
      streaming: {
        ...state.streaming,
        steps: state.streaming.steps.map((s) =>
          s.toolCallId === toolCallId
            ? {
                ...s,
                status: patch.status,
                summary: patch.summary,
                durationMs: patch.durationMs ?? s.durationMs,
                detail: patch.detail ? { ...s.detail, ...patch.detail } : s.detail,
              }
            : s,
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
        steps: finalizeRunningNonToolSteps(state.streaming.steps),
      },
    })),

  resetStreaming: () => set({ streaming: { ...INITIAL_STREAMING } }),
}));
