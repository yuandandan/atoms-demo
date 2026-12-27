import type { ContextUsageInfo, FileMap } from '@atoms-demo/shared';
import { generateText } from 'ai';
import { env } from '../config.js';
import { parseFilesJson, prisma } from '../db.js';
import { logInfo } from '../middleware/logger.js';
import { getDeepSeekModel } from './llm.js';
import { ENGINEER_SYSTEM_PROMPT } from './prompts.js';

export const AUTO_COMPACT_PERCENT_THRESHOLD = 65;
export const AUTO_COMPACT_ACTIVE_MESSAGES_THRESHOLD = 10;
export const KEEP_RECENT_MESSAGES_AUTO = 6;
export const KEEP_RECENT_MESSAGES_MANUAL_MIN = 2;
export const MIN_MESSAGES_FOR_MANUAL_COMPACT = 3;

const TOOL_DEFINITIONS_OVERHEAD_TOKENS = 620;
const PER_MESSAGE_OVERHEAD_TOKENS = 10;

export interface ContextMessageLike {
  role: string;
  content: string;
}

export function formatWorkspaceSummary(files: FileMap): string {
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, content]) => `- ${p} (${content.split('\n').length} lines)`)
    .join('\n');
}

/**
 * Bilingual token estimator calibrated for mixed Chinese/English + TypeScript code.
 */
export function estimateTextTokens(text: string | null | undefined): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(cjk * 0.65 + other * 0.24);
}

export function estimateMessageTokens(msg: ContextMessageLike): number {
  return estimateTextTokens(msg.content) + PER_MESSAGE_OVERHEAD_TOKENS;
}

export interface ComputeContextUsageInput {
  files: FileMap;
  messages: ContextMessageLike[];
  contextSummary?: string | null;
  contextCompactedCount?: number | null;
  lastContextTokens?: number | null;
  isExample?: boolean;
  maxTokens?: number;
}

export function computeContextUsage(input: ComputeContextUsageInput): ContextUsageInfo {
  const maxTokens = Math.max(1024, input.maxTokens ?? env.contextWindowTokens);
  const totalMessageCount = input.messages.length;
  const compactedCount = Math.min(Math.max(0, input.contextCompactedCount ?? 0), totalMessageCount);
  const activeMessages = input.messages.slice(compactedCount);
  const activeMessageCount = activeMessages.length;
  const trimmedSummary = (input.contextSummary ?? '').trim();
  const hasSummary = trimmedSummary.length > 0;

  const baseSystemAndFilesTokens =
    estimateTextTokens(ENGINEER_SYSTEM_PROMPT) +
    TOOL_DEFINITIONS_OVERHEAD_TOKENS +
    estimateTextTokens(formatWorkspaceSummary(input.files));
  const rawSummaryTokens = hasSummary ? estimateTextTokens(trimmedSummary) + 24 : 0;
  const rawHistoryTokens = activeMessages.reduce((acc, m) => acc + estimateMessageTokens(m), 0);
  const estimatedTotal = baseSystemAndFilesTokens + rawSummaryTokens + rawHistoryTokens;

  const hasMeasured =
    typeof input.lastContextTokens === 'number' &&
    Number.isFinite(input.lastContextTokens) &&
    input.lastContextTokens > 0;

  const usedTokens = hasMeasured ? Math.round(input.lastContextTokens!) : estimatedTotal;
  const isEstimated = !hasMeasured;

  let systemAndFilesTokens = baseSystemAndFilesTokens;
  let summaryTokens = rawSummaryTokens;
  let historyTokens = rawHistoryTokens;

  if (hasMeasured) {
    if (usedTokens >= estimatedTotal) {
      // Extra tokens represent in-flight file reads / tool outputs in the latest LLM step
      systemAndFilesTokens = baseSystemAndFilesTokens + (usedTokens - estimatedTotal);
    } else if (estimatedTotal > 0) {
      const ratio = usedTokens / estimatedTotal;
      summaryTokens = Math.round(rawSummaryTokens * ratio);
      historyTokens = Math.round(rawHistoryTokens * ratio);
      systemAndFilesTokens = Math.max(0, usedTokens - summaryTokens - historyTokens);
    }
  }

  const rawPercent = (usedTokens / maxTokens) * 100;
  const percent = Math.min(100, Number(rawPercent.toFixed(1)));

  let canCompact = true;
  let compactDisabledReason: string | undefined;

  if (input.isExample) {
    canCompact = false;
    compactDisabledReason = '演示案例为只读状态，直接对话复制为你的项目后即可使用';
  } else if (activeMessageCount < MIN_MESSAGES_FOR_MANUAL_COMPACT) {
    canCompact = false;
    compactDisabledReason = `当前对话较短（不足 ${MIN_MESSAGES_FOR_MANUAL_COMPACT} 条），暂无需整理`;
  }

  return {
    usedTokens,
    maxTokens,
    percent,
    compactedCount,
    activeMessageCount,
    totalMessageCount,
    hasSummary,
    summaryPreview: hasSummary ? trimmedSummary.slice(0, 1800) : undefined,
    canCompact,
    compactDisabledReason,
    isEstimated,
    breakdown: {
      systemAndFilesTokens,
      summaryTokens,
      historyTokens,
    },
  };
}

function buildFallbackSummary(
  existingSummary: string | null | undefined,
  messagesToCompact: ContextMessageLike[],
  files: FileMap,
): string {
  const userRequests = messagesToCompact
    .filter((m) => m.role === 'user')
    .map((m) => `- ${m.content.replace(/\s+/g, ' ').trim().slice(0, 140)}`)
    .slice(-5);

  const srcFiles = Object.keys(files)
    .filter((p) => p.startsWith('src/'))
    .sort()
    .slice(0, 12);

  const sections: string[] = [];
  if (existingSummary?.trim()) {
    sections.push(`### 历史延续摘要\n${existingSummary.trim().slice(0, 700)}`);
  }
  if (userRequests.length > 0) {
    sections.push(`### 已归档用户需求与决策\n${userRequests.join('\n')}`);
  }
  if (srcFiles.length > 0) {
    sections.push(`### 当前关键源码文件\n${srcFiles.map((f) => `- \`${f}\``).join('\n')}`);
  }
  return sections.join('\n\n') || '已归档早期对话上下文。';
}

const COMPACTION_SYSTEM_PROMPT = `你是 AI 全栈应用构建工作台的上下文压缩引擎。你的任务是将「已有历史摘要（如有）」与「待归档的较早对话记录」合并提炼为一份极度精炼、结构化的中文背景摘要，供后续 Planner 与 Engineer 持续参考。

请严格遵守：
1. 仅输出高密度要点式 Markdown 摘要，字数严格控制在 260 字以内（且应明显短于原始待归档对话），绝不输出寒暄、重复套话或源码片段。
2. 仅保留有实质内容的维度（无实质内容的维度直接省略，不要写冗长的「暂无」占位说明）：
   - **产品目标**：应用定位、核心场景与风格基调
   - **已实现模块**：核心组件与 \`src/...\` 文件路径
   - **云端数据集合**：\`src/lib/db.ts\` collection 名称与核心字段
   - **关键决策与偏好**：用户明确的视觉/交互/约束要求
3. 若新对话更新或推翻了旧摘要中的决定，以最新决定为准。`;

export async function summarizeMessagesToContext(params: {
  existingSummary?: string | null;
  messagesToCompact: ContextMessageLike[];
  files: FileMap;
  signal?: AbortSignal;
}): Promise<string> {
  const { existingSummary, messagesToCompact, files, signal } = params;

  if (!env.deepseekApiKey) {
    return buildFallbackSummary(existingSummary, messagesToCompact, files);
  }

  const transcript = messagesToCompact
    .map((m, idx) => {
      const label = m.role === 'user' ? 'User' : 'Assistant';
      const clipped = m.content.trim().slice(0, 1200);
      return `[#${idx + 1} ${label}]\n${clipped}`;
    })
    .join('\n\n');

  const promptParts = [
    existingSummary?.trim() ? `## 已有历史摘要\n${existingSummary.trim()}` : '',
    `## 当前工作区文件目录\n${formatWorkspaceSummary(files)}`,
    `## 待归档的较早对话（共 ${messagesToCompact.length} 条）\n${transcript}`,
    '请合并输出更新后的结构化背景摘要：',
  ].filter(Boolean);

  const timeoutController = new AbortController();
  const timer = setTimeout(
    () => timeoutController.abort(new Error('Compaction LLM timeout')),
    25_000,
  );
  const onParentAbort = () => timeoutController.abort(signal?.reason);
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const result = await generateText({
      model: getDeepSeekModel('none'),
      system: COMPACTION_SYSTEM_PROMPT,
      prompt: promptParts.join('\n\n'),
      temperature: 0.2,
      maxTokens: 1024,
      abortSignal: timeoutController.signal,
    });
    const text = result.text.trim();
    if (text.length >= 20) {
      return text;
    }
    return buildFallbackSummary(existingSummary, messagesToCompact, files);
  } catch (err) {
    logInfo('context_compaction_fallback', {
      reason: err instanceof Error ? err.message : 'unknown',
    });
    return buildFallbackSummary(existingSummary, messagesToCompact, files);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

export interface AutoCompactResult {
  compacted: boolean;
  newlyCompactedCount: number;
  compactedCount: number;
  summary: string | null;
  durationMs: number;
  remainingMessages: ContextMessageLike[];
  contextUsage: ContextUsageInfo;
}

/**
 * Checks whether the project's active conversation exceeds the auto-compaction
 * threshold (>= 65% estimated context usage OR > 10 uncompacted messages) while
 * always keeping the most recent 6 messages verbatim.
 */
export async function maybeAutoCompactProject(params: {
  projectId: string;
  files: FileMap;
  allMessages: ContextMessageLike[];
  contextSummary: string | null;
  contextCompactedCount: number;
  lastContextTokens: number | null;
  incomingUserMessage: string;
  signal?: AbortSignal;
}): Promise<AutoCompactResult> {
  const {
    projectId,
    files,
    allMessages,
    contextSummary,
    contextCompactedCount,
    incomingUserMessage,
    signal,
  } = params;

  const safeCompactedCount = Math.min(Math.max(0, contextCompactedCount), allMessages.length);
  const activeMessages = allMessages.slice(safeCompactedCount);

  // Estimate context occupancy including the incoming user prompt
  const estimatedUsage = computeContextUsage({
    files,
    messages: [...allMessages, { role: 'user', content: incomingUserMessage }],
    contextSummary,
    contextCompactedCount: safeCompactedCount,
    lastContextTokens: null,
  });

  const shouldCompact =
    activeMessages.length > KEEP_RECENT_MESSAGES_AUTO &&
    (estimatedUsage.percent >= AUTO_COMPACT_PERCENT_THRESHOLD ||
      activeMessages.length > AUTO_COMPACT_ACTIVE_MESSAGES_THRESHOLD);

  if (!shouldCompact) {
    return {
      compacted: false,
      newlyCompactedCount: 0,
      compactedCount: safeCompactedCount,
      summary: contextSummary,
      durationMs: 0,
      remainingMessages: activeMessages,
      contextUsage: computeContextUsage({
        files,
        messages: allMessages,
        contextSummary,
        contextCompactedCount: safeCompactedCount,
        lastContextTokens: params.lastContextTokens,
      }),
    };
  }

  const startMs = Date.now();
  const splitIdx = activeMessages.length - KEEP_RECENT_MESSAGES_AUTO;
  const toCompact = activeMessages.slice(0, splitIdx);
  const remainingMessages = activeMessages.slice(splitIdx);

  const nextSummary = await summarizeMessagesToContext({
    existingSummary: contextSummary,
    messagesToCompact: toCompact,
    files,
    signal,
  });

  const nextCompactedCount = safeCompactedCount + toCompact.length;
  const durationMs = Math.max(1, Date.now() - startMs);

  await prisma.project.update({
    where: { id: projectId },
    data: {
      contextSummary: nextSummary,
      contextCompactedCount: nextCompactedCount,
      lastContextTokens: null,
    },
  });

  const nextUsage = computeContextUsage({
    files,
    messages: allMessages,
    contextSummary: nextSummary,
    contextCompactedCount: nextCompactedCount,
    lastContextTokens: null,
  });

  logInfo('context_auto_compacted', {
    projectId,
    newlyCompactedCount: toCompact.length,
    compactedCount: nextCompactedCount,
    remainingCount: remainingMessages.length,
    beforePercent: estimatedUsage.percent,
    afterPercent: nextUsage.percent,
    durationMs,
  });

  return {
    compacted: true,
    newlyCompactedCount: toCompact.length,
    compactedCount: nextCompactedCount,
    summary: nextSummary,
    durationMs,
    remainingMessages,
    contextUsage: nextUsage,
  };
}

export interface ManualCompactResult {
  projectId: string;
  newlyCompactedCount: number;
  compactedCount: number;
  contextSummary: string;
  durationMs: number;
  beforeTokens: number;
  afterTokens: number;
  contextUsage: ContextUsageInfo;
}

export async function compactProjectContextManually(
  projectId: string,
  ownerToken: string,
): Promise<ManualCompactResult> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      messages: { orderBy: { createdAt: 'asc' } },
    },
  });

  if (!project) {
    throw new Error('PROJECT_NOT_FOUND');
  }
  if (project.isExample || project.ownerToken !== ownerToken) {
    throw new Error('PROJECT_FORBIDDEN');
  }

  const files = parseFilesJson(project.filesJson);
  const safeCompactedCount = Math.min(
    Math.max(0, project.contextCompactedCount),
    project.messages.length,
  );
  const activeMessages = project.messages.slice(safeCompactedCount);

  if (activeMessages.length < MIN_MESSAGES_FOR_MANUAL_COMPACT) {
    throw new Error('NOT_ENOUGH_MESSAGES');
  }

  const beforeUsage = computeContextUsage({
    files,
    messages: project.messages,
    contextSummary: project.contextSummary,
    contextCompactedCount: safeCompactedCount,
    lastContextTokens: project.lastContextTokens,
    isExample: project.isExample,
  });

  const keepCount =
    activeMessages.length > KEEP_RECENT_MESSAGES_AUTO
      ? KEEP_RECENT_MESSAGES_AUTO
      : KEEP_RECENT_MESSAGES_MANUAL_MIN;
  const splitIdx = Math.max(1, activeMessages.length - keepCount);
  const toCompact = activeMessages.slice(0, splitIdx);

  const startMs = Date.now();
  const nextSummary = await summarizeMessagesToContext({
    existingSummary: project.contextSummary,
    messagesToCompact: toCompact,
    files,
  });
  const durationMs = Math.max(1, Date.now() - startMs);
  const nextCompactedCount = safeCompactedCount + toCompact.length;

  await prisma.project.update({
    where: { id: project.id },
    data: {
      contextSummary: nextSummary,
      contextCompactedCount: nextCompactedCount,
      lastContextTokens: null,
    },
  });

  const afterUsage = computeContextUsage({
    files,
    messages: project.messages,
    contextSummary: nextSummary,
    contextCompactedCount: nextCompactedCount,
    lastContextTokens: null,
    isExample: project.isExample,
  });

  logInfo('context_manual_compacted', {
    projectId: project.id,
    newlyCompactedCount: toCompact.length,
    compactedCount: nextCompactedCount,
    beforeTokens: beforeUsage.usedTokens,
    afterTokens: afterUsage.usedTokens,
    durationMs,
  });

  return {
    projectId: project.id,
    newlyCompactedCount: toCompact.length,
    compactedCount: nextCompactedCount,
    contextSummary: nextSummary,
    durationMs,
    beforeTokens: beforeUsage.usedTokens,
    afterTokens: afterUsage.usedTokens,
    contextUsage: afterUsage,
  };
}

export function buildSystemPromptWithSummary(
  baseSystemPrompt: string,
  contextSummary: string | null | undefined,
  compactedCount: number,
): string {
  const trimmed = (contextSummary ?? '').trim();
  if (!trimmed) return baseSystemPrompt;
  return `${baseSystemPrompt}\n\n## Compacted Earlier Conversation Summary (${compactedCount} earlier messages archived)\nThe following summary captures key decisions, implemented modules, database schemas, and user preferences from earlier turns of this project. Honor these constraints unless the user explicitly overrides them:\n\n${trimmed}`;
}
