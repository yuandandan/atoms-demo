import { z } from 'zod';

// ============================================================
// Constants & Security Boundaries
// ============================================================

export const BRIDGE_PREFIX = 'ATOMS_BRIDGE:';

export const VFS_LIMITS = {
  MAX_FILE_BYTES: 100 * 1024, // 100 KB per file
  MAX_FILE_COUNT: 50,
} as const;

export const APP_DATA_LIMITS = {
  MAX_RECORD_BYTES: 16 * 1024, // 16 KB per record
  MAX_RECORDS_PER_PROJECT: 500,
} as const;

export const UPLOAD_LIMITS = {
  MAX_FILE_BYTES: 5 * 1024 * 1024, // 5 MB per image
  MAX_ATTACHMENTS_PER_MESSAGE: 4,
  ALLOWED_MIME_TYPES: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const,
} as const;

export type AllowedImageMimeType = (typeof UPLOAD_LIMITS.ALLOWED_MIME_TYPES)[number];

export type ImageSearchProvider = 'unsplash' | 'pexels' | 'wikimedia';

export const REASONING_EFFORTS = ['none', 'low', 'medium', 'high'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export const reasoningEffortSchema = z.enum(REASONING_EFFORTS);

export const SANDBOX_MODES = ['browser', 'container'] as const;
export type SandboxMode = (typeof SANDBOX_MODES)[number];
export const sandboxModeSchema = z.enum(SANDBOX_MODES);

export const SANDBOX_KINDS = ['dev', 'prod'] as const;
export type SandboxKind = (typeof SANDBOX_KINDS)[number];
export const sandboxKindSchema = z.enum(SANDBOX_KINDS);

export const DEPLOYMENT_STATUSES = ['live', 'paused'] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];
export const deploymentStatusSchema = z.enum(DEPLOYMENT_STATUSES);

export const DEPLOY_MODES = ['snapshot', 'container'] as const;
export type DeployMode = (typeof DEPLOY_MODES)[number];
export const deployModeSchema = z.enum(DEPLOY_MODES);

export const CONTAINER_STATUSES = [
  'creating',
  'running',
  'paused',
  'stopped',
  'destroyed',
  'error',
] as const;
export type ContainerStatus = (typeof CONTAINER_STATUSES)[number];
export const containerStatusSchema = z.enum(CONTAINER_STATUSES);

export const sandboxResourceLimitsSchema = z.object({
  memoryMb: z.number().int().positive(),
  cpus: z.number().positive(),
  pidsLimit: z.number().int().positive(),
});

export type SandboxResourceLimits = z.infer<typeof sandboxResourceLimitsSchema>;

export const sandboxPolicyLimitsSchema = sandboxResourceLimitsSchema.extend({
  maxRunning: z.number().int().positive(),
  idlePauseAfterSec: z.number().int().positive(),
  idleStopAfterSec: z.number().int().positive(),
  idleDestroyAfterSec: z.number().int().positive(),
});

export type SandboxPolicyLimits = z.infer<typeof sandboxPolicyLimitsSchema>;

export const sandboxStatsSchema = z.object({
  cpuPercent: z.number().nonnegative(),
  memoryMb: z.number().nonnegative(),
  memoryLimitMb: z.number().positive(),
  memoryPercent: z.number().nonnegative(),
  pids: z.number().int().nonnegative(),
});

export type SandboxStats = z.infer<typeof sandboxStatsSchema>;

export const sandboxStateInfoSchema = z.object({
  projectId: z.string(),
  projectName: z.string().optional(),
  kind: sandboxKindSchema.optional(),
  slug: z.string().optional(),
  deploymentStatus: deploymentStatusSchema.optional(),
  mode: sandboxModeSchema,
  status: containerStatusSchema,
  containerId: z.string().optional(),
  containerName: z.string().optional(),
  previewUrl: z.string().optional(),
  createdAt: z.string().optional(),
  lastActiveAt: z.string().optional(),
  pausedAt: z.string().optional(),
  stoppedAt: z.string().optional(),
  idlePauseAfterSec: z.number().int().positive(),
  idleStopAfterSec: z.number().int().positive(),
  idleDestroyAfterSec: z.number().int().positive(),
  limits: sandboxResourceLimitsSchema,
  stats: sandboxStatsSchema.optional(),
  error: z.string().optional(),
});

export type SandboxStateInfo = z.infer<typeof sandboxStateInfoSchema>;

export const sandboxPoolSummarySchema = z.object({
  dockerAvailable: z.boolean(),
  maxRunning: z.number().int().positive(),
  runningCount: z.number().int().nonnegative(),
  pausedCount: z.number().int().nonnegative(),
  stoppedCount: z.number().int().nonnegative(),
  items: z.array(sandboxStateInfoSchema),
});

export type SandboxPoolSummary = z.infer<typeof sandboxPoolSummarySchema>;

export interface ContextUsageBreakdown {
  systemAndFilesTokens: number;
  summaryTokens: number;
  historyTokens: number;
}

export interface ContextUsageInfo {
  usedTokens: number;
  maxTokens: number;
  percent: number;
  compactedCount: number;
  activeMessageCount: number;
  totalMessageCount: number;
  hasSummary: boolean;
  summaryPreview?: string;
  canCompact: boolean;
  compactDisabledReason?: string;
  isEstimated: boolean;
  breakdown: ContextUsageBreakdown;
}

/** Files that cannot be overwritten or deleted by the Agent or manual editor */
export const PROTECTED_FILES = new Set<string>([
  'src/lib/preview-bridge.ts',
  'src/lib/db.ts',
  'src/lib/api.ts',
  'server/runtime.ts',
]);

/** Entry files that cannot be deleted */
export const UNDELETABLE_FILES = new Set<string>([
  'src/App.tsx',
  'src/main.tsx',
  'src/index.css',
  'public/index.html',
  'package.json',
  'src/lib/preview-bridge.ts',
  'src/lib/db.ts',
  'src/lib/api.ts',
  'server/runtime.ts',
]);

/**
 * Normalizes and validates a VFS file path.
 * Rejects path traversal, absolute paths, null bytes, and invalid characters.
 */
export function normalizeVfsPath(
  rawPath: string,
): { ok: true; path: string } | { ok: false; error: string } {
  const trimmed = rawPath.trim().replace(/^\/+/, '').replace(/\\/g, '/');
  if (!trimmed) {
    return { ok: false, error: 'File path cannot be empty.' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'File path contains invalid null byte.' };
  }
  const segments = trimmed.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    return { ok: false, error: `Unsafe file path rejected: "${rawPath}"` };
  }
  if (!/^[a-zA-Z0-9._\-/]+$/.test(trimmed)) {
    return { ok: false, error: `File path contains unsupported characters: "${rawPath}"` };
  }
  return { ok: true, path: trimmed };
}

export function isValidCollectionName(name: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_-]{0,48}$/.test(name);
}

// ============================================================
// Core Domain Types & Schemas
// ============================================================

export type FileMap = Record<string, string>;

export const selectedElementSchema = z.object({
  tagName: z.string(),
  text: z.string().max(300),
  className: z.string().max(500),
  domPath: z.string().max(500),
  id: z.string().max(120).optional(),
  ariaLabel: z.string().max(200).optional(),
});

export type SelectedElementInfo = z.infer<typeof selectedElementSchema>;

export const previewErrorSchema = z.object({
  source: z.enum(['runtime', 'compile', 'unhandledrejection', 'react']),
  message: z.string().max(2000),
  stack: z.string().max(4000).optional(),
  file: z.string().max(300).optional(),
  line: z.number().optional(),
  column: z.number().optional(),
});

export type PreviewErrorInfo = z.infer<typeof previewErrorSchema>;

export const chatAttachmentSchema = z.object({
  id: z.string().min(1).max(64),
  url: z.string().min(1).max(500),
  name: z.string().min(1).max(255),
  mimeType: z.enum(UPLOAD_LIMITS.ALLOWED_MIME_TYPES),
  size: z.number().int().nonnegative().max(UPLOAD_LIMITS.MAX_FILE_BYTES),
});

export type ChatAttachment = z.infer<typeof chatAttachmentSchema>;

export const imageSearchResultSchema = z.object({
  url: z.string(),
  thumbUrl: z.string(),
  alt: z.string(),
  width: z.number(),
  height: z.number(),
  author: z.string(),
  authorUrl: z.string().optional(),
  source: z.enum(['unsplash', 'pexels', 'wikimedia']),
});

export type ImageSearchResult = z.infer<typeof imageSearchResultSchema>;

export const toolStepDetailSchema = z.object({
  kind: z.enum(['images', 'command']).optional(),
  query: z.string().optional(),
  provider: z.enum(['unsplash', 'pexels', 'wikimedia']).optional(),
  images: z.array(imageSearchResultSchema).optional(),
  command: z.string().optional(),
  exitCode: z.number().int().optional(),
  output: z.string().optional(),
  truncated: z.boolean().optional(),
  contentPreview: z.string().optional(),
  lineCount: z.number().optional(),
  isNew: z.boolean().optional(),
  oldText: z.string().optional(),
  newText: z.string().optional(),
  files: z.array(z.string()).optional(),
  readPreview: z.string().optional(),
  errorMessage: z.string().optional(),
});

export type ToolStepDetail = z.infer<typeof toolStepDetailSchema>;

export const messageStepSchema = z.object({
  id: z.string(),
  type: z.enum(['stage', 'thinking', 'plan', 'tool', 'compaction']),
  agent: z.enum(['planner', 'engineer']).optional(),
  label: z.string().optional(),
  content: z.string().optional(),
  toolCallId: z.string().optional(),
  toolName: z.string().optional(),
  argsSummary: z.string().optional(),
  filePath: z.string().optional(),
  status: z.enum(['running', 'success', 'error']),
  summary: z.string().optional(),
  durationMs: z.number().optional(),
  detail: toolStepDetailSchema.optional(),
});

export type MessageStep = z.infer<typeof messageStepSchema>;

export interface SystemConfigInfo {
  provider: string;
  model: string;
  twoStagePlanner: boolean;
  agentMaxSteps: number;
  llmConfigured: boolean;
  visionEnabled: boolean;
  imageSearchProvider: ImageSearchProvider;
  contextWindowTokens: number;
  defaultReasoningEffort: ReasoningEffort;
  supportedReasoningEfforts: ReasoningEffort[];
  containerSandboxAvailable: boolean;
  sandboxLimits: SandboxPolicyLimits;
}

export const DEFAULT_IMAGE_ONLY_PROMPT = '请参考这张图片来设计和实现界面';

export const chatRequestSchema = z
  .object({
    projectId: z.string().min(1),
    ownerToken: z.string().min(4).max(128),
    message: z.string().max(8000).default(''),
    mode: z.enum(['auto', 'resolve', 'engineer']).default('auto'),
    reasoningEffort: reasoningEffortSchema.optional(),
    selectedElement: selectedElementSchema.optional(),
    previewError: previewErrorSchema.optional(),
    attachments: z
      .array(chatAttachmentSchema)
      .max(UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE)
      .optional(),
  })
  .refine(
    (data) =>
      data.message.trim().length > 0 ||
      (data.attachments !== undefined && data.attachments.length > 0),
    {
      message: 'Message text or at least one image attachment is required.',
      path: ['message'],
    },
  );

export type ChatRequest = z.infer<typeof chatRequestSchema>;

// ============================================================
// SSE Event Protocol (AG-UI aligned)
// ============================================================

export type SseEvent =
  | {
      type: 'project_forked';
      fromProjectId: string;
      projectId: string;
      projectName: string;
    }
  | {
      type: 'project_renamed';
      projectId: string;
      name: string;
    }
  | {
      type: 'run_started';
      runId: string;
      projectId: string;
      model?: string;
      reasoningEffort?: ReasoningEffort;
      startedAt?: string;
    }
  | {
      type: 'context_compacted';
      stepId: string;
      compactedCount: number;
      newlyCompactedCount: number;
      summary: string;
      durationMs?: number;
      contextUsage: ContextUsageInfo;
    }
  | {
      type: 'agent_stage';
      agent: 'planner' | 'engineer';
      label: string;
    }
  | {
      type: 'reasoning_delta';
      agent: 'planner' | 'engineer';
      stepId: string;
      delta: string;
    }
  | {
      type: 'text_delta';
      agent: 'planner' | 'engineer';
      delta: string;
    }
  | {
      type: 'tool_start';
      toolCallId: string;
      name: string;
      label?: string;
      argsSummary: string;
      filePath?: string;
      detail?: ToolStepDetail;
    }
  | {
      type: 'tool_end';
      toolCallId: string;
      name: string;
      ok: boolean;
      summary: string;
      filePath?: string;
      durationMs?: number;
      detail?: ToolStepDetail;
    }
  | {
      type: 'file_upsert';
      path: string;
      content: string;
    }
  | {
      type: 'file_delete';
      path: string;
    }
  | {
      type: 'version_created';
      versionNumber: number;
      title: string;
      changedFiles: string[];
    }
  | {
      type: 'run_error';
      message: string;
    }
  | {
      type: 'run_finished';
      runId: string;
      versionNumber?: number;
      durationMs?: number;
      model?: string;
      reasoningEffort?: ReasoningEffort;
      finishedAt?: string;
      usage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
      };
      contextUsage?: ContextUsageInfo;
    };

// ============================================================
// Starter Prompt Cards (Empty Workspace Welcome)
// ============================================================

export interface StarterPromptCard {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  prompt: string;
}

export const STARTER_PROMPTS: StarterPromptCard[] = [
  {
    id: 'coffee-booking',
    category: '预约系统 · Full-Stack DB',
    title: '精品咖啡馆在线预约与手冲菜单',
    subtitle: '含实时预约表单、状态管理、精选豆单展示，数据持久化至云端集合',
    prompt:
      '构建一个极简克制的精品咖啡馆「Kōhī Studio」在线预约与风味豆单系统。包含顶部导航、精选单品豆单展示、支持按日期/人数/座位类型提交预约的表单，以及可筛选和切换状态（已确认/已完成/已取消）的预约管理列表。所有预约记录必须通过 src/lib/db.ts 存入 bookings 集合并支持刷新保留。',
  },
  {
    id: 'expense-dashboard',
    category: '数据仪表盘 · Full-Stack DB',
    title: '个人记账与月度预算仪表盘',
    subtitle: '收支分类统计、预算进度条、快速记账弹窗与历史流水筛选',
    prompt:
      '创建一个专业现代的个人记账与月度预算管理应用。顶部展示本月总支出、剩余预算和日均消费 KPI 卡片，中间提供按餐饮/交通/居住/订阅/娱乐的分类占比可视化进度条，下方展示可按分类搜索筛选的账单明细表，支持新增和删除记账记录，数据通过 src/lib/db.ts 持久化存储在 expenses 集合。',
  },
  {
    id: 'saas-waitlist',
    category: '品牌落地页 · Waitlist',
    title: 'AI 开发者工具落地页 + Waitlist',
    subtitle: 'Linear 质感 Hero、核心特性网格、定价对比表与真实候补名单收集',
    prompt:
      '设计一个对标 Linear 与 Vercel 审美风格的开发者基础设施产品「PulseGrid」官网落地页。包含克制精致的 Hero 区域、三栏核心能力特性网格、可交互的月付/年付定价切换卡片、FAQ 折叠面板，以及一个真实的 Early Access Waitlist 报名表单（提交邮箱与团队规模存入 waitlist 集合，并实时显示当前已加入人数）。',
  },
  {
    id: 'pomodoro-tasks',
    category: '效率工具 · Full-Stack DB',
    title: '专注番茄钟与任务清单工作台',
    subtitle: '可自定义时长的倒计时器、专注统计记录与持久化待办任务管理',
    prompt:
      '打造一个极简沉浸的专注番茄钟与每日任务清单应用。左侧为精美的环形进度番茄钟（支持专注 25 分钟 / 短休 5 分钟 / 长休 15 分钟切换，开始/暂停/重置，完成后自动记录一次专注会话到 focus_sessions 集合），右侧为持久化待办任务列表（支持新建、勾选完成、设置优先级和删除，数据存入 tasks 集合）。',
  },
];
