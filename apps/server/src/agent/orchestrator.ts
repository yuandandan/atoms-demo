import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { ChatRequest, FileMap, MessageStep, SseEvent } from '@atoms-demo/shared';
import { streamText } from 'ai';
import { nanoid } from 'nanoid';
import { env } from '../config.js';
import { parseFilesJson, prisma } from '../db.js';
import { logError, logInfo } from '../middleware/logger.js';
import { ENGINEER_SYSTEM_PROMPT, PLANNER_SYSTEM_PROMPT } from './prompts.js';
import { type VfsWorkspace, createVfsTools } from './tools.js';

const deepseekProvider = createOpenAICompatible({
  name: 'deepseek',
  apiKey: env.deepseekApiKey,
  baseURL: env.deepseekBaseUrl,
});

function shouldRunPlanner(
  req: ChatRequest,
  existingFiles: FileMap,
  existingMessageCount: number,
): boolean {
  if (req.mode === 'resolve' || req.mode === 'engineer') return false;
  if (req.previewError || req.selectedElement) return false;
  // First meaningful prompt on a fresh project always runs Planner
  if (existingMessageCount === 0) return true;
  // If user writes a substantial new feature request (> 40 chars) or asks to build/redesign/add module
  const text = req.message.trim();
  if (text.length >= 45) return true;
  if (/新建|重构|重新设计|完整|系统|模块|页面|dashboard|redesign|build/i.test(text)) {
    return true;
  }
  // Small tweak on existing multi-file app -> skip Planner for faster turnaround
  const hasMultipleSrcFiles =
    Object.keys(existingFiles).filter((p) => p.startsWith('src/')).length >= 4;
  return !hasMultipleSrcFiles;
}

function buildVersionTitle(
  userMessage: string,
  mode: ChatRequest['mode'],
  changedFiles: string[],
): string {
  if (mode === 'resolve') {
    return '修复运行时/编译错误';
  }
  const clean = userMessage.replace(/\s+/g, ' ').trim();
  if (clean.length <= 28) return clean;
  if (changedFiles.length === 1) {
    return `${clean.slice(0, 24)}…`;
  }
  return `${clean.slice(0, 26)}…`;
}

function formatWorkspaceSummary(files: FileMap): string {
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([p, content]) => `- ${p} (${content.split('\n').length} lines)`)
    .join('\n');
}

function buildUserContextPrompt(req: ChatRequest): string {
  const parts: string[] = [req.message.trim()];

  if (req.selectedElement) {
    const el = req.selectedElement;
    parts.push(
      `\n[Selected Element Context]\n- Tag: <${el.tagName}>\n- Text: "${el.text}"\n- ClassName: "${el.className}"\n- DOM Path: ${el.domPath}${el.id ? `\n- ID: #${el.id}` : ''}\nPlease focus your modification precisely on this UI element and its immediate component.`,
    );
  }

  if (req.previewError) {
    const err = req.previewError;
    parts.push(
      `\n[Preview Error Report (${err.source})]\nMessage: ${err.message}${err.file ? `\nFile: ${err.file}${err.line ? `:${err.line}` : ''}` : ''}${err.stack ? `\nStack:\n${err.stack.slice(0, 1500)}` : ''}\nPlease inspect the relevant file(s) and fix the root cause cleanly.`,
    );
  }

  return parts.join('\n');
}

export interface RunAgentOptions {
  projectId: string;
  request: ChatRequest;
  emit: (event: SseEvent) => void;
  signal: AbortSignal;
}

export async function runAgentTurn({ projectId, request, emit, signal }: RunAgentOptions) {
  const runId = `run_${nanoid(10)}`;
  const startedAt = Date.now();

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      messages: {
        orderBy: { createdAt: 'asc' },
        take: 14,
      },
    },
  });

  if (!project) {
    emit({ type: 'run_error', message: `Project not found: ${projectId}` });
    return;
  }

  if (!env.deepseekApiKey) {
    emit({
      type: 'run_error',
      message: 'Server LLM API key (DEEPSEEK_API_KEY) is not configured.',
    });
    return;
  }

  emit({ type: 'run_started', runId, projectId });

  // Compose combined abort signal (client abort + server timeout)
  const timeoutController = new AbortController();
  const timeoutTimer = setTimeout(() => {
    timeoutController.abort(new Error(`Agent timeout after ${env.agentTimeoutMs}ms`));
  }, env.agentTimeoutMs);

  const combinedController = new AbortController();
  const onAbort = () => combinedController.abort(signal.reason || timeoutController.signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  timeoutController.signal.addEventListener('abort', onAbort, { once: true });

  const initialFiles = parseFilesJson(project.filesJson);
  const workspace: VfsWorkspace = {
    files: { ...initialFiles },
    changedFiles: new Set<string>(),
  };

  const userPromptWithContext = buildUserContextPrompt(request);
  const recentHistory = project.messages.slice(-8).map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content.slice(0, 1800),
  }));

  let plannerText = '';
  let engineerText = '';
  const engineerSteps: MessageStep[] = [];
  let promptTokens = 0;
  let completionTokens = 0;

  try {
    const model = deepseekProvider(env.deepseekModel);
    const runPlanner = shouldRunPlanner(request, workspace.files, project.messages.length);

    // ==========================================================
    // Stage 1: Planner (Architecture & Data Model Breakdown)
    // ==========================================================
    if (runPlanner) {
      emit({
        type: 'agent_stage',
        agent: 'planner',
        label: 'Planner 正在分析需求并拆解应用架构...',
      });

      const plannerStream = streamText({
        model,
        system: PLANNER_SYSTEM_PROMPT,
        messages: [
          ...recentHistory,
          {
            role: 'user',
            content: `Current workspace files:\n${formatWorkspaceSummary(workspace.files)}\n\nUser request:\n${userPromptWithContext}`,
          },
        ],
        abortSignal: combinedController.signal,
      });

      for await (const delta of plannerStream.textStream) {
        if (combinedController.signal.aborted) break;
        plannerText += delta;
        emit({ type: 'text_delta', agent: 'planner', delta });
      }

      const planUsage = await plannerStream.usage.catch(() => null);
      if (planUsage) {
        promptTokens += planUsage.promptTokens || 0;
        completionTokens += planUsage.completionTokens || 0;
      }
    }

    if (combinedController.signal.aborted) {
      emit({ type: 'run_finished', runId });
      return;
    }

    // ==========================================================
    // Stage 2: Engineer (Multi-Step VFS Tool Calling Loop)
    // ==========================================================
    emit({
      type: 'agent_stage',
      agent: 'engineer',
      label:
        request.mode === 'resolve'
          ? 'Engineer 正在诊断报错并实施定向修复...'
          : 'Engineer 正在编写多文件代码并接入云端数据...',
    });

    const tools = createVfsTools(workspace, {
      onToolStart: (info) => {
        engineerSteps.push({
          id: info.toolCallId,
          type: 'tool',
          agent: 'engineer',
          toolCallId: info.toolCallId,
          toolName: info.name,
          argsSummary: info.argsSummary,
          filePath: info.filePath,
          status: 'running',
        });
        emit({
          type: 'tool_start',
          toolCallId: info.toolCallId,
          name: info.name,
          argsSummary: info.argsSummary,
          filePath: info.filePath,
        });
      },
      onToolEnd: (info) => {
        const idx = engineerSteps.findIndex((s) => s.toolCallId === info.toolCallId);
        if (idx !== -1) {
          engineerSteps[idx] = {
            ...engineerSteps[idx]!,
            status: info.ok ? 'success' : 'error',
            summary: info.summary,
          };
        }
        emit({
          type: 'tool_end',
          toolCallId: info.toolCallId,
          name: info.name,
          ok: info.ok,
          summary: info.summary,
          filePath: info.filePath,
        });
      },
      onFileUpsert: (filePath, content) => {
        emit({ type: 'file_upsert', path: filePath, content });
      },
      onFileDelete: (filePath) => {
        emit({ type: 'file_delete', path: filePath });
      },
    });

    const engineerMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...recentHistory,
      {
        role: 'user',
        content: [
          `Current workspace files:\n${formatWorkspaceSummary(workspace.files)}`,
          plannerText ? `\nArchitect Plan from Planner:\n${plannerText}` : '',
          `\nUser Request:\n${userPromptWithContext}`,
          '\nNow execute the required file edits using the tools and then provide a concise summary.',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];

    const engineerStream = streamText({
      model,
      system: ENGINEER_SYSTEM_PROMPT,
      messages: engineerMessages,
      tools,
      maxSteps: env.agentMaxSteps,
      abortSignal: combinedController.signal,
    });

    for await (const delta of engineerStream.textStream) {
      if (combinedController.signal.aborted) break;
      engineerText += delta;
      emit({ type: 'text_delta', agent: 'engineer', delta });
    }

    const engUsage = await engineerStream.usage.catch(() => null);
    if (engUsage) {
      promptTokens += engUsage.promptTokens || 0;
      completionTokens += engUsage.completionTokens || 0;
    }

    if (combinedController.signal.aborted) {
      emit({ type: 'run_finished', runId });
      return;
    }

    // ==========================================================
    // Stage 3: Atomic Persistence (Messages + Version + Files)
    // ==========================================================
    const changedFiles = Array.from(workspace.changedFiles);
    const hasFileChanges = changedFiles.length > 0;
    const nextVersion = hasFileChanges ? project.currentVersion + 1 : undefined;
    const versionTitle = nextVersion
      ? buildVersionTitle(request.message, request.mode, changedFiles)
      : '';

    const finalEngineerText =
      engineerText.trim() ||
      (hasFileChanges
        ? `已完成 ${changedFiles.length} 个文件的更新（${changedFiles.join('、')}）。`
        : '已完成检查，本次未修改文件。');

    await prisma.$transaction(async (tx) => {
      await tx.message.create({
        data: {
          projectId,
          role: 'user',
          content: request.message.trim(),
        },
      });

      if (plannerText.trim()) {
        await tx.message.create({
          data: {
            projectId,
            role: 'assistant',
            agentRole: 'planner',
            content: plannerText.trim(),
          },
        });
      }

      await tx.message.create({
        data: {
          projectId,
          role: 'assistant',
          agentRole: 'engineer',
          content: finalEngineerText,
          stepsJson: engineerSteps.length > 0 ? JSON.stringify(engineerSteps) : null,
          versionNumber: nextVersion ?? null,
        },
      });

      if (nextVersion) {
        await tx.projectVersion.create({
          data: {
            projectId,
            versionNumber: nextVersion,
            title: versionTitle,
            filesJson: JSON.stringify(workspace.files),
            changedFilesJson: JSON.stringify(changedFiles),
          },
        });

        await tx.project.update({
          where: { id: projectId },
          data: {
            filesJson: JSON.stringify(workspace.files),
            currentVersion: nextVersion,
          },
        });
      }
    });

    if (nextVersion) {
      emit({
        type: 'version_created',
        versionNumber: nextVersion,
        title: versionTitle,
        changedFiles,
      });
    }

    logInfo('agent_run_completed', {
      runId,
      projectId,
      model: env.deepseekModel,
      durationMs: Date.now() - startedAt,
      toolCalls: engineerSteps.length,
      changedFilesCount: changedFiles.length,
      versionNumber: nextVersion ?? null,
      promptTokens,
      completionTokens,
    });

    emit({
      type: 'run_finished',
      runId,
      versionNumber: nextVersion,
      usage: { promptTokens, completionTokens },
    });
  } catch (err) {
    if (combinedController.signal.aborted) {
      logInfo('agent_run_aborted', {
        runId,
        projectId,
        durationMs: Date.now() - startedAt,
      });
      emit({ type: 'run_finished', runId });
      return;
    }

    logError('agent_run_failed', err, {
      runId,
      projectId,
      model: env.deepseekModel,
      durationMs: Date.now() - startedAt,
    });

    emit({
      type: 'run_error',
      message: err instanceof Error ? err.message : 'Agent execution failed unexpectedly.',
    });
  } finally {
    clearTimeout(timeoutTimer);
    signal.removeEventListener('abort', onAbort);
    timeoutController.signal.removeEventListener('abort', onAbort);
  }
}
