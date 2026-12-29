import {
  type ChatAttachment,
  type ChatRequest,
  DEFAULT_IMAGE_ONLY_PROMPT,
  type FileMap,
  type MessageStep,
  type ReasoningEffort,
  type SseEvent,
} from '@atoms-demo/shared';
import { type CoreMessage, type ImagePart, type TextPart, generateText, streamText } from 'ai';
import { nanoid } from 'nanoid';
import { env } from '../config.js';
import { parseFilesJson, prisma } from '../db.js';
import { logError, logInfo } from '../middleware/logger.js';
import { sandboxManager } from '../sandbox/index.js';
import {
  PREINSTALLED_SANDBOX_PACKAGES,
  readExtraDependenciesFromDisk,
} from '../sandbox/workspace-sync.js';
import { readUploadedImageByUrl } from '../services/upload-service.js';
import {
  buildSystemPromptWithSummary,
  computeContextUsage,
  formatWorkspaceSummary,
  maybeAutoCompactProject,
} from './context-manager.js';
import { getDeepSeekModel } from './llm.js';
import {
  CONTAINER_ENGINEER_ADDON,
  CONTAINER_PLANNER_ADDON,
  ENGINEER_SYSTEM_PROMPT,
  PLANNER_SYSTEM_PROMPT,
} from './prompts.js';
import { type VfsWorkspace, createVfsTools } from './tools.js';

function isDefaultProjectName(name: string): boolean {
  const trimmed = name.trim();
  return /^未命名应用(\s*\d+)?$/.test(trimmed) || trimmed === '我的第一个应用';
}

function sanitizeProjectTitle(raw: string): string {
  return raw
    .split('\n')[0]!
    .replace(/^["'「」『』《》【】*#\-:\s]+/, '')
    .replace(/["'「」『』《》【】。！？.,;:!?\s]+$/, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 16);
}

function fallbackProjectTitle(userMessage: string): string {
  const firstClause = userMessage.split(/[，。！？、,.!?;；\n]/u)[0] ?? userMessage;
  const cleaned = firstClause
    .replace(
      /^(请|帮我|帮忙|我想|我要|能否|麻烦)?(构建|创建|设计|做|写|开发|生成|打造)(一个|一套|一款)?/u,
      '',
    )
    .replace(/["'「」『』《》()（）[\]【】]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const candidate = cleaned.slice(0, 12).trim();
  return candidate.length >= 2 ? candidate : '智能应用工作台';
}

async function autoRenameProject(
  projectId: string,
  originalName: string,
  userMessage: string,
  emit: (event: SseEvent) => void,
): Promise<void> {
  let nextName = '';

  try {
    const titleController = new AbortController();
    const timer = setTimeout(() => titleController.abort(), 15_000);
    try {
      const result = await generateText({
        model: getDeepSeekModel('none'),
        system:
          '你是一个应用产品命名专家。根据用户的首条应用构建需求，提炼一个精炼、专业、直观的中文应用名称（4-12个字）。只输出名称本身，绝对不要加引号、书名号、标点符号、序号或解释。例如：赛博极光作品集、手冲咖啡在线预约、月度预算记账本。',
        prompt: `用户需求：${userMessage.slice(0, 600)}`,
        maxTokens: 256,
        temperature: 0.2,
        abortSignal: titleController.signal,
      });
      nextName = sanitizeProjectTitle(result.text);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    logInfo('auto_rename_fallback', {
      projectId,
      reason: err instanceof Error ? err.message : 'unknown',
    });
  }

  if (nextName.length < 2) {
    nextName = fallbackProjectTitle(userMessage);
  }

  try {
    // Only overwrite if user has not manually renamed the project in the meantime
    const updated = await prisma.project.updateMany({
      where: {
        id: projectId,
        name: originalName,
      },
      data: {
        name: nextName,
      },
    });
    if (updated.count > 0) {
      emit({
        type: 'project_renamed',
        projectId,
        name: nextName,
      });
      logInfo('project_auto_renamed', {
        projectId,
        from: originalName,
        to: nextName,
      });
    }
  } catch (err) {
    logError('project_auto_rename_db_failed', err, { projectId });
  }
}

function shouldRunPlanner(
  req: ChatRequest,
  existingFiles: FileMap,
  existingMessageCount: number,
): boolean {
  if (req.mode === 'resolve' || req.mode === 'engineer') return false;
  if (req.previewError || req.selectedElement) return false;
  if (existingMessageCount === 0) return true;
  const text = req.message.trim();
  if (text.length >= 45) return true;
  if (/新建|重构|重新设计|完整|系统|模块|页面|dashboard|redesign|build/i.test(text)) {
    return true;
  }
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

function buildUserContextPrompt(req: ChatRequest, effectiveMessage: string): string {
  const parts: string[] = [effectiveMessage];

  if (req.attachments && req.attachments.length > 0) {
    const lines = req.attachments.map(
      (att, idx) =>
        `${idx + 1}. "${att.name}" (${att.mimeType}, ${Math.max(1, Math.round(att.size / 1024))}KB) -> embeddable URL: \`${att.url}\``,
    );
    parts.push(
      `\n[Attached Images (${req.attachments.length})]\n${lines.join('\n')}\nYou can inspect these attached images directly. If the user wants any of them displayed inside the generated webpage (e.g. logo, hero image, product photo, avatar), use its exact relative \`url\` in \`<img src="..." />\`.`,
    );
  }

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

async function loadAttachmentImageParts(
  attachments: ChatAttachment[] | undefined,
): Promise<ImagePart[]> {
  if (!attachments || attachments.length === 0) return [];
  const parts: ImagePart[] = [];
  for (const att of attachments) {
    const loaded = await readUploadedImageByUrl(att.url);
    if (!loaded) continue;
    parts.push({
      type: 'image',
      image: loaded.buffer,
      mimeType: loaded.mimeType,
    });
  }
  return parts;
}

function buildMultimodalUserContent(
  text: string,
  imageParts: ImagePart[],
): string | Array<TextPart | ImagePart> {
  if (imageParts.length === 0) return text;
  return [{ type: 'text', text }, ...imageParts];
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

  const reasoningEffort: ReasoningEffort = request.reasoningEffort ?? env.defaultReasoningEffort;

  emit({
    type: 'run_started',
    runId,
    projectId,
    model: env.deepseekModel,
    reasoningEffort,
    startedAt: new Date(startedAt).toISOString(),
  });

  const effectiveUserMessage = request.message.trim() || DEFAULT_IMAGE_ONLY_PROMPT;

  // Fire concurrent auto-renaming for unnamed / default projects
  const shouldRename = !project.isExample && isDefaultProjectName(project.name);
  const renamePromise = shouldRename
    ? autoRenameProject(projectId, project.name, effectiveUserMessage, emit)
    : Promise.resolve();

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

  const isContainerMode = project.sandboxMode === 'container';
  let containerReady = false;
  // Warm up / wake container concurrently while Planner runs so Engineer has zero wait time
  const containerWarmupPromise: Promise<void> = isContainerMode
    ? sandboxManager
        .isContainerSandboxAvailable()
        .then(async (available) => {
          if (!available) return;
          await sandboxManager.dockerProvider.ensureRunning(
            projectId,
            workspace.files,
            project.ownerToken,
          );
          containerReady = true;
        })
        .catch((err) => {
          logError('sandbox_warmup_failed', err, { projectId });
        })
    : Promise.resolve();

  const attachmentImageParts = await loadAttachmentImageParts(request.attachments);
  const userPromptWithContext = buildUserContextPrompt(request, effectiveUserMessage);

  let plannerText = '';
  let engineerText = '';
  const traceSteps: MessageStep[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let lastStepContextTokens = 0;

  let activeContextSummary: string | null = project.contextSummary ?? null;
  let activeCompactedCount = project.contextCompactedCount ?? 0;

  // Auto-compact older messages when context usage >= 65% or uncompacted messages > 10
  const compactResult = await maybeAutoCompactProject({
    projectId,
    files: workspace.files,
    allMessages: project.messages.map((m) => ({ role: m.role, content: m.content })),
    contextSummary: activeContextSummary,
    contextCompactedCount: activeCompactedCount,
    lastContextTokens: project.lastContextTokens,
    incomingUserMessage: userPromptWithContext,
    signal: combinedController.signal,
  });

  activeContextSummary = compactResult.summary;
  activeCompactedCount = compactResult.compactedCount;

  if (compactResult.compacted && compactResult.summary) {
    const compactStepId = `compact_${nanoid(8)}`;
    const compactSummaryLabel = `已归档 ${compactResult.newlyCompactedCount} 条早期对话`;
    traceSteps.push({
      id: compactStepId,
      type: 'compaction',
      label: '整理记忆',
      summary: compactSummaryLabel,
      content: compactResult.summary,
      status: 'success',
      durationMs: compactResult.durationMs,
    });
    emit({
      type: 'context_compacted',
      stepId: compactStepId,
      compactedCount: compactResult.compactedCount,
      newlyCompactedCount: compactResult.newlyCompactedCount,
      summary: compactResult.summary,
      durationMs: compactResult.durationMs,
      contextUsage: compactResult.contextUsage,
    });
  }

  const activeHistory: CoreMessage[] = compactResult.remainingMessages.map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content.slice(0, 4000),
  }));

  let activeThinkingId: string | null = null;
  let activeThinkingStart = 0;

  function pushReasoningDelta(agent: 'planner' | 'engineer', delta: string) {
    if (!delta) return;
    if (!activeThinkingId) {
      activeThinkingId = `think_${nanoid(8)}`;
      activeThinkingStart = Date.now();
      traceSteps.push({
        id: activeThinkingId,
        type: 'thinking',
        agent,
        label: '思考',
        content: delta,
        status: 'running',
      });
    } else {
      const idx = traceSteps.findIndex((s) => s.id === activeThinkingId);
      if (idx !== -1) {
        traceSteps[idx] = {
          ...traceSteps[idx]!,
          content: (traceSteps[idx]!.content ?? '') + delta,
        };
      }
    }
    emit({
      type: 'reasoning_delta',
      agent,
      stepId: activeThinkingId,
      delta,
    });
  }

  function closeActiveThinking() {
    if (!activeThinkingId) return;
    const idx = traceSteps.findIndex((s) => s.id === activeThinkingId);
    if (idx !== -1) {
      traceSteps[idx] = {
        ...traceSteps[idx]!,
        status: 'success',
        durationMs: Math.max(1, Date.now() - activeThinkingStart),
      };
    }
    activeThinkingId = null;
  }

  try {
    const model = getDeepSeekModel(reasoningEffort);
    const runPlanner = shouldRunPlanner(request, workspace.files, project.messages.length);

    // ==========================================================
    // Stage 1: Planner (Architecture & Data Model Breakdown)
    // ==========================================================
    if (runPlanner) {
      const plannerStart = Date.now();
      emit({
        type: 'agent_stage',
        agent: 'planner',
        label: '正在规划应用结构与功能方案...',
      });

      const plannerUserText = `Current workspace files:\n${formatWorkspaceSummary(workspace.files)}\n\nUser request:\n${userPromptWithContext}`;
      const plannerMessages: CoreMessage[] = [
        ...activeHistory,
        {
          role: 'user',
          content: buildMultimodalUserContent(plannerUserText, attachmentImageParts),
        },
      ];

      let plannerStepRecorded = false;
      const plannerSystemPrompt = isContainerMode
        ? `${PLANNER_SYSTEM_PROMPT}${CONTAINER_PLANNER_ADDON}`
        : PLANNER_SYSTEM_PROMPT;

      const plannerStream = streamText({
        model,
        system: buildSystemPromptWithSummary(
          plannerSystemPrompt,
          activeContextSummary,
          activeCompactedCount,
        ),
        messages: plannerMessages,
        abortSignal: combinedController.signal,
        onStepFinish: (step) => {
          const p = step.usage?.promptTokens || 0;
          const c = step.usage?.completionTokens || 0;
          if (p > 0 || c > 0) {
            plannerStepRecorded = true;
            promptTokens += p;
            completionTokens += c;
            if (p > 0) {
              lastStepContextTokens = p + c;
            }
          }
        },
      });

      for await (const part of plannerStream.fullStream) {
        if (combinedController.signal.aborted) break;
        if (part.type === 'reasoning') {
          pushReasoningDelta('planner', part.textDelta);
        } else if (part.type === 'text-delta') {
          closeActiveThinking();
          plannerText += part.textDelta;
          emit({ type: 'text_delta', agent: 'planner', delta: part.textDelta });
        }
      }
      closeActiveThinking();

      if (plannerText.trim()) {
        traceSteps.push({
          id: `plan_${nanoid(8)}`,
          type: 'plan',
          agent: 'planner',
          label: '规划方案',
          content: plannerText.trim(),
          status: 'success',
          durationMs: Math.max(1, Date.now() - plannerStart),
        });
      }

      if (!plannerStepRecorded) {
        const planUsage = await plannerStream.usage.catch(() => null);
        if (planUsage) {
          const p = planUsage.promptTokens || 0;
          const c = planUsage.completionTokens || 0;
          promptTokens += p;
          completionTokens += c;
          if (p > 0) {
            lastStepContextTokens = p + c;
          }
        }
      }
    }

    if (combinedController.signal.aborted) {
      await renamePromise;
      emit({
        type: 'run_finished',
        runId,
        durationMs: Date.now() - startedAt,
        model: env.deepseekModel,
        reasoningEffort,
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    // Ensure container is awake and synced before Engineer edits or executes commands
    await containerWarmupPromise;

    // ==========================================================
    // Stage 2: Engineer (Multi-Step VFS Tool Calling Loop)
    // ==========================================================
    emit({
      type: 'agent_stage',
      agent: 'engineer',
      label:
        request.mode === 'resolve'
          ? '正在定位报错并进行定向修复...'
          : isContainerMode && containerReady
            ? '正在编写界面、交互与数据逻辑并自检...'
            : '正在编写界面、交互与数据逻辑...',
    });

    const tools = createVfsTools(workspace, {
      onToolStart: (info) => {
        closeActiveThinking();
        // Fold any pre-tool step narration into the trace instead of gluing it onto final summary
        if (engineerText.trim()) {
          traceSteps.push({
            id: `note_${nanoid(8)}`,
            type: 'thinking',
            agent: 'engineer',
            label: '思考',
            content: engineerText.trim(),
            status: 'success',
          });
          engineerText = '';
        }
        traceSteps.push({
          id: info.toolCallId,
          type: 'tool',
          agent: 'engineer',
          label: info.label,
          toolCallId: info.toolCallId,
          toolName: info.name,
          argsSummary: info.argsSummary,
          filePath: info.filePath,
          status: 'running',
          detail: info.detail,
        });
        emit({
          type: 'tool_start',
          toolCallId: info.toolCallId,
          name: info.name,
          label: info.label,
          argsSummary: info.argsSummary,
          filePath: info.filePath,
          detail: info.detail,
        });
      },
      onToolEnd: (info) => {
        const idx = traceSteps.findIndex((s) => s.toolCallId === info.toolCallId);
        if (idx !== -1) {
          traceSteps[idx] = {
            ...traceSteps[idx]!,
            status: info.ok ? 'success' : 'error',
            summary: info.summary,
            durationMs: info.durationMs,
            detail: {
              ...traceSteps[idx]!.detail,
              ...info.detail,
            },
          };
        }
        emit({
          type: 'tool_end',
          toolCallId: info.toolCallId,
          name: info.name,
          ok: info.ok,
          summary: info.summary,
          filePath: info.filePath,
          durationMs: info.durationMs,
          detail: info.detail,
        });
      },
      onFileUpsert: async (filePath, content) => {
        if (isContainerMode && containerReady) {
          await sandboxManager.dockerProvider
            .upsertFile(projectId, filePath, content, workspace.files)
            .catch((err) => logError('sandbox_upsert_sync_failed', err, { projectId, filePath }));
        }
        emit({ type: 'file_upsert', path: filePath, content });
      },
      onFileDelete: async (filePath) => {
        if (isContainerMode && containerReady) {
          await sandboxManager.dockerProvider
            .deleteFile(projectId, filePath, workspace.files)
            .catch((err) => logError('sandbox_delete_sync_failed', err, { projectId, filePath }));
        }
        emit({ type: 'file_delete', path: filePath });
      },
      execCommand:
        isContainerMode && containerReady
          ? async (command) => {
              const res = await sandboxManager.dockerProvider.exec(projectId, command);
              if (res.ok && res.mutatesPackages) {
                try {
                  const diskExtraDeps = await readExtraDependenciesFromDisk(projectId);
                  const currentPkg = workspace.files['package.json'];
                  let parsed: Record<string, unknown> = {
                    name: 'atoms-generated-app',
                    version: '1.0.0',
                    private: true,
                    dependencies: {},
                  };
                  if (currentPkg) {
                    try {
                      parsed = JSON.parse(currentPkg) as Record<string, unknown>;
                    } catch {
                      // fallback to default skeleton
                    }
                  }
                  const existingDeps =
                    parsed.dependencies && typeof parsed.dependencies === 'object'
                      ? (parsed.dependencies as Record<string, string>)
                      : {};
                  const nextDeps: Record<string, string> = {};
                  for (const [k, v] of Object.entries(existingDeps)) {
                    if (PREINSTALLED_SANDBOX_PACKAGES.has(k) && typeof v === 'string') {
                      nextDeps[k] = v;
                    }
                  }
                  for (const [k, v] of Object.entries(diskExtraDeps)) {
                    nextDeps[k] = v;
                  }
                  parsed.dependencies = Object.fromEntries(
                    Object.entries(nextDeps).sort(([a], [b]) => a.localeCompare(b)),
                  );
                  const serialized = `${JSON.stringify(parsed, null, 2)}\n`;
                  workspace.files['package.json'] = serialized;
                  workspace.changedFiles.add('package.json');
                  emit({ type: 'file_upsert', path: 'package.json', content: serialized });
                } catch (err) {
                  logError('sandbox_pkg_sync_back_failed', err, { projectId, command });
                }
              }
              return res;
            }
          : undefined,
    });

    const engineerSystemPrompt =
      isContainerMode && containerReady
        ? `${ENGINEER_SYSTEM_PROMPT}${CONTAINER_ENGINEER_ADDON}`
        : ENGINEER_SYSTEM_PROMPT;

    const engineerUserText = [
      `Current workspace files:\n${formatWorkspaceSummary(workspace.files)}`,
      plannerText ? `\nArchitect Plan from Planner:\n${plannerText}` : '',
      `\nUser Request:\n${userPromptWithContext}`,
      isContainerMode && containerReady
        ? '\nNow execute the required full-stack file edits using the exact frontend framework requested by the user (Vue 3 `.vue` SFC / Svelte `.svelte` / Vanilla HTML+TS / or React 18 default; install any extra third-party packages with `npm install <pkg>` if needed; backend in server/db.ts + server/index.ts using Hono + node:sqlite, frontend calling apiFetch from src/lib/api.ts). Then run the matching typecheck/build command (`npx vue-tsc --noEmit` + `npm run build` for Vue 3, `npx tsc --noEmit` for React/TS, `npm run build` for Svelte) and test `curl -s http://127.0.0.1:3000/api/health` (plus core API endpoints) inside the container before providing a concise summary.'
        : '\nNow execute the required file edits using the exact frontend framework requested by the user (Vue 3 / React 18 / Vanilla HTML+TS; declare any extra frontend packages in package.json dependencies) and then provide a concise summary.',
    ]
      .filter(Boolean)
      .join('\n');

    const engineerMessages: CoreMessage[] = [
      ...activeHistory,
      {
        role: 'user',
        content: buildMultimodalUserContent(engineerUserText, attachmentImageParts),
      },
    ];

    let engineerStepsRecorded = false;
    const engineerStream = streamText({
      model,
      system: buildSystemPromptWithSummary(
        engineerSystemPrompt,
        activeContextSummary,
        activeCompactedCount,
      ),
      messages: engineerMessages,
      tools,
      maxSteps: env.agentMaxSteps,
      abortSignal: combinedController.signal,
      onStepFinish: (step) => {
        const p = step.usage?.promptTokens || 0;
        const c = step.usage?.completionTokens || 0;
        if (p > 0 || c > 0) {
          engineerStepsRecorded = true;
          promptTokens += p;
          completionTokens += c;
          // Single-step context window occupancy is determined by the latest LLM call
          if (p > 0) {
            lastStepContextTokens = p + c;
          }
        }
      },
    });

    for await (const part of engineerStream.fullStream) {
      if (combinedController.signal.aborted) break;
      if (part.type === 'reasoning') {
        pushReasoningDelta('engineer', part.textDelta);
      } else if (part.type === 'text-delta') {
        closeActiveThinking();
        engineerText += part.textDelta;
        emit({ type: 'text_delta', agent: 'engineer', delta: part.textDelta });
      }
    }
    closeActiveThinking();

    if (!engineerStepsRecorded) {
      const steps = await engineerStream.steps.catch(() => []);
      if (steps.length > 0) {
        for (const step of steps) {
          const p = step.usage?.promptTokens || 0;
          const c = step.usage?.completionTokens || 0;
          promptTokens += p;
          completionTokens += c;
          if (p > 0) {
            lastStepContextTokens = p + c;
          }
        }
      } else {
        const engUsage = await engineerStream.usage.catch(() => null);
        if (engUsage) {
          const p = engUsage.promptTokens || 0;
          const c = engUsage.completionTokens || 0;
          promptTokens += p;
          completionTokens += c;
          if (p > 0) {
            lastStepContextTokens = p + c;
          }
        }
      }
    }

    if (combinedController.signal.aborted) {
      await renamePromise;
      emit({
        type: 'run_finished',
        runId,
        durationMs: Date.now() - startedAt,
        model: env.deepseekModel,
        reasoningEffort,
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    // Ensure project auto-rename has completed before finishing the stream
    await renamePromise;

    // ==========================================================
    // Stage 3: Atomic Persistence (Messages + Version + Files)
    // ==========================================================
    const totalDurationMs = Math.max(1000, Date.now() - startedAt);
    const finishedAtIso = new Date().toISOString();
    const changedFiles = Array.from(workspace.changedFiles);
    const hasFileChanges = changedFiles.length > 0;
    const nextVersion = hasFileChanges ? project.currentVersion + 1 : undefined;
    const versionTitle = nextVersion
      ? buildVersionTitle(effectiveUserMessage, request.mode, changedFiles)
      : '';

    const finalEngineerText =
      engineerText.trim() ||
      (hasFileChanges
        ? `已完成 ${changedFiles.length} 个文件的更新（${changedFiles.join('、')}）。`
        : '已完成检查，本次未修改文件。');

    const userCreatedAt = new Date(startedAt);
    const assistantCreatedAt = new Date(Math.max(Date.now(), startedAt + 10));
    const attachmentsJson =
      request.attachments && request.attachments.length > 0
        ? JSON.stringify(request.attachments)
        : null;

    const persistedLastContextTokens =
      lastStepContextTokens > 0 ? lastStepContextTokens : (project.lastContextTokens ?? null);

    await prisma.$transaction(async (tx) => {
      await tx.message.create({
        data: {
          projectId,
          role: 'user',
          content: effectiveUserMessage,
          attachmentsJson,
          createdAt: userCreatedAt,
        },
      });

      await tx.message.create({
        data: {
          projectId,
          role: 'assistant',
          agentRole: 'engineer',
          content: finalEngineerText,
          stepsJson: traceSteps.length > 0 ? JSON.stringify(traceSteps) : null,
          versionNumber: nextVersion ?? null,
          durationMs: totalDurationMs,
          model: env.deepseekModel,
          promptTokens: promptTokens > 0 ? promptTokens : null,
          completionTokens: completionTokens > 0 ? completionTokens : null,
          reasoningEffort,
          createdAt: assistantCreatedAt,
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
            lastContextTokens: persistedLastContextTokens,
          },
        });
      } else if (persistedLastContextTokens !== null) {
        await tx.project.update({
          where: { id: projectId },
          data: {
            lastContextTokens: persistedLastContextTokens,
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

    const totalTokens = promptTokens + completionTokens;
    const updatedMessagesForUsage = [
      ...project.messages.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: effectiveUserMessage },
      { role: 'assistant', content: finalEngineerText },
    ];
    const finalContextUsage = computeContextUsage({
      files: workspace.files,
      messages: updatedMessagesForUsage,
      contextSummary: activeContextSummary,
      contextCompactedCount: activeCompactedCount,
      lastContextTokens: persistedLastContextTokens,
      isExample: project.isExample,
    });

    logInfo('agent_run_completed', {
      runId,
      projectId,
      model: env.deepseekModel,
      reasoningEffort,
      durationMs: totalDurationMs,
      traceSteps: traceSteps.length,
      changedFilesCount: changedFiles.length,
      versionNumber: nextVersion ?? null,
      promptTokens,
      completionTokens,
      totalTokens,
      lastStepContextTokens: persistedLastContextTokens,
      contextPercent: finalContextUsage.percent,
    });

    emit({
      type: 'run_finished',
      runId,
      versionNumber: nextVersion,
      durationMs: totalDurationMs,
      model: env.deepseekModel,
      reasoningEffort,
      finishedAt: finishedAtIso,
      usage: { promptTokens, completionTokens, totalTokens },
      contextUsage: finalContextUsage,
    });
  } catch (err) {
    await renamePromise.catch(() => {});
    if (combinedController.signal.aborted) {
      logInfo('agent_run_aborted', {
        runId,
        projectId,
        durationMs: Date.now() - startedAt,
      });
      emit({
        type: 'run_finished',
        runId,
        durationMs: Date.now() - startedAt,
        model: env.deepseekModel,
        finishedAt: new Date().toISOString(),
      });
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
