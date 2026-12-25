import type {
  ChatAttachment,
  ChatRequest,
  ContextUsageInfo,
  PreviewErrorInfo,
  SseEvent,
  SystemConfigInfo,
} from '@atoms-demo/shared';
import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { type ChatMessageItem, ChatPanel } from '../components/chat/ChatPanel';
import { DatabasePane } from '../components/database/DatabasePane';
import { CodePane } from '../components/editor/CodePane';
import {
  type ProjectListItem,
  TopToolbar,
  type VersionSummary,
} from '../components/layout/TopToolbar';
import { PreviewPane } from '../components/preview/PreviewPane';
import { PublishModal } from '../components/publish/PublishModal';
import { getOwnerToken } from '../lib/owner-token';
import { streamChat } from '../lib/sse';
import { trpc } from '../lib/trpc';
import { useWorkspaceStore } from '../stores/workspace';

interface LoadedProject {
  id: string;
  name: string;
  description: string;
  currentVersion: number;
  isExample: boolean;
  recordCount: number;
  contextUsage: ContextUsageInfo;
  messages: ChatMessageItem[];
  versions: VersionSummary[];
  deployment: {
    id: string;
    slug: string;
    versionNumber: number;
    publishedAt: string;
    updatedAt: string;
  } | null;
}

export function WorkspacePage() {
  const { projectId: routeProjectId } = useParams<{ projectId?: string }>();
  const navigate = useNavigate();
  const ownerToken = useRef(getOwnerToken()).current;

  const {
    activeTab,
    files,
    setFiles,
    upsertFile,
    deleteFile,
    previewingVersion,
    setPreviewingVersion,
    selectedElement,
    setSelectedElement,
    clearPreviewErrors,
    startStreaming,
    setStreamingRunMeta,
    setStreamingStage,
    appendReasoningDelta,
    appendStreamingText,
    addCompactionStep,
    addToolStep,
    updateToolStep,
    setStreamingError,
    finishStreaming,
    resetStreaming,
    setSystemConfig,
    reasoningEffort,
  } = useWorkspaceStore();

  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [currentProject, setCurrentProject] = useState<LoadedProject | null>(null);
  const [totalDbRecords, setTotalDbRecords] = useState(0);
  const [initialLoading, setInitialLoading] = useState(true);
  const [savingCode, setSavingCode] = useState(false);
  const [compactingContext, setCompactingContext] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Resizable Split Pane (default 38% left / 62% right)
  const [leftRatio, setLeftRatio] = useState(38);
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const abortRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<ChatRequest | null>(null);
  const loadedProjectIdRef = useRef<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3000);
  }, []);

  const refreshProjectList = useCallback(async () => {
    const list = await trpc.project.list.query({ ownerToken });
    setProjects(list);
    return list;
  }, [ownerToken]);

  const refreshDbCount = useCallback(async (projectId: string) => {
    try {
      const summary = await trpc.appData.summary.query({ projectId });
      setTotalDbRecords(summary.totalRecords);
    } catch {
      // ignore
    }
  }, []);

  const loadProject = useCallback(
    async (projectId: string) => {
      const data = await trpc.project.get.query({ projectId, ownerToken });
      loadedProjectIdRef.current = data.id;
      setCurrentProject({
        id: data.id,
        name: data.name,
        description: data.description,
        currentVersion: data.currentVersion,
        isExample: data.isExample,
        recordCount: data.recordCount,
        contextUsage: data.contextUsage,
        messages: data.messages,
        versions: data.versions,
        deployment: data.deployment,
      });
      setTotalDbRecords(data.recordCount);
      setFiles(data.files, true);
      setPreviewingVersion(null);
      clearPreviewErrors();
    },
    [ownerToken, setFiles, setPreviewingVersion, clearPreviewErrors],
  );

  // Fetch server model & system configuration (read-only, zero secrets)
  useEffect(() => {
    let active = true;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SystemConfigInfo | null) => {
        if (active && data) {
          setSystemConfig(data);
        }
      })
      .catch(() => {
        // ignore transient errors
      });
    return () => {
      active = false;
    };
  }, [setSystemConfig]);

  // Bootstrap initial workspace (runs once per route change without unmounting active workspace)
  useEffect(() => {
    let cancelled = false;
    async function init() {
      if (routeProjectId && loadedProjectIdRef.current === routeProjectId) {
        setInitialLoading(false);
        return;
      }
      if (!loadedProjectIdRef.current) {
        setInitialLoading(true);
      }
      try {
        const list = await refreshProjectList();
        if (cancelled) return;
        const targetId =
          routeProjectId && list.some((p) => p.id === routeProjectId)
            ? routeProjectId
            : list.find((p) => p.id === 'example-coffee-booking')?.id || list[0]?.id;

        if (targetId) {
          if (loadedProjectIdRef.current !== targetId) {
            await loadProject(targetId);
          }
          if (!cancelled && routeProjectId !== targetId) {
            navigate(`/project/${targetId}`, { replace: true });
          }
        } else {
          const created = await trpc.project.create.mutate({ ownerToken, name: '我的第一个应用' });
          await refreshProjectList();
          await loadProject(created.id);
          if (!cancelled) {
            navigate(`/project/${created.id}`, { replace: true });
          }
        }
      } finally {
        if (!cancelled) setInitialLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [routeProjectId, navigate, ownerToken, refreshProjectList, loadProject]);

  // Split Pane Drag Handlers
  useEffect(() => {
    if (!isDragging) return;
    function handleMove(e: MouseEvent) {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(58, Math.max(26, pct));
      setLeftRatio(clamped);
    }
    function handleUp() {
      setIsDragging(false);
    }
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [isDragging]);

  async function handleSelectProject(projectId: string) {
    if (projectId === currentProject?.id) return;
    abortRef.current?.abort();
    resetStreaming();
    setSelectedElement(null);
    navigate(`/project/${projectId}`);
    await loadProject(projectId);
  }

  async function handleCreateProject() {
    abortRef.current?.abort();
    resetStreaming();
    const created = await trpc.project.create.mutate({
      ownerToken,
      name: `未命名应用 ${projects.filter((p) => !p.isExample).length + 1}`,
    });
    await refreshProjectList();
    navigate(`/project/${created.id}`);
    await loadProject(created.id);
    showToast('已创建新项目工作区');
  }

  async function handleRenameProject(projectId: string, name: string) {
    await trpc.project.rename.mutate({ projectId, ownerToken, name });
    await refreshProjectList();
    if (currentProject?.id === projectId) {
      setCurrentProject((prev) => (prev ? { ...prev, name } : prev));
    }
    showToast(`项目已重命名为「${name}」`);
  }

  async function handleDeleteProject(projectId: string) {
    if (!window.confirm('确定删除该项目及其所有版本和数据吗？')) return;
    await trpc.project.delete.mutate({ projectId, ownerToken });
    const list = await refreshProjectList();
    if (currentProject?.id === projectId) {
      const fallback = list[0]?.id;
      if (fallback) {
        navigate(`/project/${fallback}`, { replace: true });
        await loadProject(fallback);
      }
    }
    showToast('项目已删除');
  }

  async function handlePreviewVersion(versionNumber: number | null) {
    if (!currentProject) return;
    if (versionNumber === null || versionNumber === currentProject.currentVersion) {
      await loadProject(currentProject.id);
      return;
    }
    const ver = await trpc.version.get.query({
      projectId: currentProject.id,
      versionNumber,
    });
    setFiles(ver.files, true);
    setPreviewingVersion(versionNumber);
    showToast(`正在预览历史快照 v${versionNumber}`);
  }

  async function handleRollbackVersion(versionNumber: number) {
    if (!currentProject) return;
    const res = await trpc.version.rollback.mutate({
      projectId: currentProject.id,
      ownerToken,
      targetVersion: versionNumber,
    });
    await refreshProjectList();
    if (res.forked) {
      navigate(`/project/${res.projectId}`, { replace: true });
    }
    await loadProject(res.projectId);
    showToast(`已回滚至 v${versionNumber} 并生成新版本 v${res.versionNumber}`);
  }

  async function handleSaveManualCode() {
    if (!currentProject) return;
    setSavingCode(true);
    try {
      const res = await trpc.project.saveFiles.mutate({
        projectId: currentProject.id,
        ownerToken,
        files,
      });
      await refreshProjectList();
      if (res.forked) {
        navigate(`/project/${res.projectId}`, { replace: true });
      }
      await loadProject(res.projectId);
      showToast(
        res.forked
          ? `已自动 Fork 到个人工作区并保存为 v${res.versionNumber}`
          : `已保存为新版本 v${res.versionNumber}`,
      );
    } finally {
      setSavingCode(false);
    }
  }

  async function handlePublish() {
    if (!currentProject) return;
    setPublishing(true);
    try {
      const res = await trpc.deployment.publish.mutate({
        projectId: currentProject.id,
        ownerToken,
      });
      await refreshProjectList();
      if (res.forked) {
        navigate(`/project/${res.projectId}`, { replace: true });
      }
      await loadProject(res.projectId);
      showToast(`已发布冻结快照 v${res.versionNumber} 到 /share/${res.slug}`);
    } finally {
      setPublishing(false);
    }
  }

  const executeChat = useCallback(
    async (req: ChatRequest) => {
      lastRequestRef.current = req;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      startStreaming(req.message, req.attachments);
      setPreviewingVersion(null);
      if (req.selectedElement) {
        setSelectedElement(null);
      }

      let activeProjectId = req.projectId;
      let didFork = false;

      const handleEvent = (ev: SseEvent) => {
        switch (ev.type) {
          case 'project_forked':
            activeProjectId = ev.projectId;
            didFork = true;
            showToast(`已自动静默 Fork 到「${ev.projectName}」`);
            break;
          case 'project_renamed':
            setCurrentProject((prev) =>
              prev && (prev.id === ev.projectId || activeProjectId === ev.projectId)
                ? { ...prev, name: ev.name }
                : prev,
            );
            setProjects((prev) =>
              prev.map((p) => (p.id === ev.projectId ? { ...p, name: ev.name } : p)),
            );
            break;
          case 'run_started':
            setStreamingRunMeta(ev.runId, ev.model, ev.startedAt);
            break;
          case 'context_compacted':
            addCompactionStep({
              id: ev.stepId,
              type: 'compaction',
              label: '上下文压缩',
              summary: `已归档 ${ev.newlyCompactedCount} 条早期对话`,
              content: ev.summary,
              status: 'success',
              durationMs: ev.durationMs,
            });
            setCurrentProject((prev) => (prev ? { ...prev, contextUsage: ev.contextUsage } : prev));
            break;
          case 'agent_stage':
            setStreamingStage(ev.agent, ev.label);
            break;
          case 'reasoning_delta':
            appendReasoningDelta(ev.agent, ev.stepId, ev.delta);
            break;
          case 'text_delta':
            appendStreamingText(ev.agent, ev.delta);
            break;
          case 'tool_start':
            addToolStep({
              id: ev.toolCallId,
              type: 'tool',
              agent: 'engineer',
              label: ev.label,
              toolCallId: ev.toolCallId,
              toolName: ev.name,
              argsSummary: ev.argsSummary,
              filePath: ev.filePath,
              status: 'running',
              detail: ev.detail,
            });
            break;
          case 'tool_end':
            updateToolStep(ev.toolCallId, {
              status: ev.ok ? 'success' : 'error',
              summary: ev.summary,
              durationMs: ev.durationMs,
              detail: ev.detail,
            });
            break;
          case 'file_upsert':
            upsertFile(ev.path, ev.content, false);
            break;
          case 'file_delete':
            deleteFile(ev.path);
            break;
          case 'version_created':
            clearPreviewErrors();
            showToast(`已生成版本 v${ev.versionNumber}`);
            break;
          case 'run_error':
            setStreamingError(ev.message);
            break;
          case 'run_finished':
            if (ev.contextUsage) {
              setCurrentProject((prev) =>
                prev ? { ...prev, contextUsage: ev.contextUsage! } : prev,
              );
            }
            finishStreaming();
            break;
        }
      };

      try {
        await streamChat({
          request: req,
          signal: controller.signal,
          onEvent: handleEvent,
        });

        await refreshProjectList();
        if (didFork) {
          navigate(`/project/${activeProjectId}`, { replace: true });
        }
        await loadProject(activeProjectId);
        resetStreaming();
      } catch (err) {
        if (controller.signal.aborted) {
          resetStreaming();
          showToast('已中止本次生成');
          return;
        }
        setStreamingError(err instanceof Error ? err.message : '请求失败，请重试');
      }
    },
    [
      addCompactionStep,
      addToolStep,
      appendReasoningDelta,
      appendStreamingText,
      clearPreviewErrors,
      deleteFile,
      finishStreaming,
      loadProject,
      navigate,
      refreshProjectList,
      resetStreaming,
      setPreviewingVersion,
      setSelectedElement,
      setStreamingError,
      setStreamingRunMeta,
      setStreamingStage,
      showToast,
      startStreaming,
      updateToolStep,
      upsertFile,
    ],
  );

  function handleSendMessage(text: string, attachments?: ChatAttachment[]) {
    if (!currentProject) return;
    const req: ChatRequest = {
      projectId: currentProject.id,
      ownerToken,
      message: text,
      mode: selectedElement ? 'engineer' : 'auto',
      reasoningEffort,
      selectedElement: selectedElement ?? undefined,
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
    };
    void executeChat(req);
  }

  function handleResolveError(err: PreviewErrorInfo) {
    if (!currentProject) return;
    const req: ChatRequest = {
      projectId: currentProject.id,
      ownerToken,
      message: `请修复预览报错：${err.message}`,
      mode: 'resolve',
      reasoningEffort,
      previewError: err,
    };
    void executeChat(req);
  }

  async function handleCompactContext() {
    if (!currentProject || compactingContext) return;
    setCompactingContext(true);
    try {
      const res = await trpc.project.compactContext.mutate({
        projectId: currentProject.id,
        ownerToken,
      });
      setCurrentProject((prev) =>
        prev && prev.id === res.projectId ? { ...prev, contextUsage: res.contextUsage } : prev,
      );
      showToast(
        `已压缩归档 ${res.newlyCompactedCount} 条早期对话，上下文占比 ${res.contextUsage.percent.toFixed(1)}%`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '上下文压缩失败');
    } finally {
      setCompactingContext(false);
    }
  }

  function handleStopStreaming() {
    abortRef.current?.abort();
  }

  function handleRetryLast() {
    if (lastRequestRef.current) {
      void executeChat(lastRequestRef.current);
    }
  }

  if (initialLoading || !currentProject) {
    return (
      <div
        className="h-screen flex flex-col items-center justify-center gap-3"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-secondary)' }}
      >
        <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--focus-ring)' }} />
        <span className="text-[13px] font-medium">正在初始化 Atoms 工作台...</span>
      </div>
    );
  }

  return (
    <div
      className="h-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <TopToolbar
        projects={projects}
        currentProject={currentProject}
        versions={currentProject.versions}
        totalDbRecords={totalDbRecords}
        onSelectProject={(id) => void handleSelectProject(id)}
        onCreateProject={() => void handleCreateProject()}
        onRenameProject={handleRenameProject}
        onDeleteProject={handleDeleteProject}
        onPreviewVersion={(v) => void handlePreviewVersion(v)}
        onRollbackVersion={handleRollbackVersion}
        onOpenPublish={() => setPublishOpen(true)}
      />

      {/* Resizable Split Workspace */}
      <div
        ref={containerRef}
        className="flex-1 flex min-h-0 overflow-hidden relative"
        style={{ userSelect: isDragging ? 'none' : 'auto' }}
      >
        {/* Left Pane: Agent Collaboration Chat */}
        <div
          data-testid="left-pane"
          style={{ width: `${leftRatio}%`, maxWidth: `${leftRatio}%` }}
          className="h-full min-w-[300px] shrink-0 overflow-hidden"
        >
          <ChatPanel
            projectId={currentProject.id}
            isExample={currentProject.isExample}
            messages={currentProject.messages}
            versions={currentProject.versions}
            currentVersion={currentProject.currentVersion}
            contextUsage={currentProject.contextUsage}
            isCompacting={compactingContext}
            onCompactContext={() => void handleCompactContext()}
            onSendMessage={handleSendMessage}
            onStopStreaming={handleStopStreaming}
            onRetryLast={handleRetryLast}
            onPreviewVersion={(v) => void handlePreviewVersion(v)}
            onRollbackVersion={(v) => void handleRollbackVersion(v)}
          />
        </div>

        {/* Smooth Draggable Divider */}
        <div
          onMouseDown={() => setIsDragging(true)}
          onDoubleClick={() => setLeftRatio(38)}
          title="拖动调整分屏比例（双击恢复 38/62）"
          className="w-1.5 shrink-0 cursor-col-resize relative group flex items-center justify-center"
          style={{ backgroundColor: 'var(--border-subtle)' }}
        >
          <div className="absolute inset-y-0 -left-1 -right-1 z-10" />
          <div
            className="w-0.5 h-full transition-colors"
            style={{
              backgroundColor: isDragging ? 'var(--focus-ring)' : 'transparent',
            }}
          />
          <div
            className="w-1 h-8 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
            style={{ backgroundColor: 'var(--focus-ring)' }}
          />
        </div>

        {/* Right Pane: Preview / Code / Database */}
        <div className="flex-1 h-full min-w-0 overflow-hidden relative">
          {isDragging && <div className="absolute inset-0 z-30" />}

          <div className={activeTab === 'preview' ? 'h-full' : 'hidden'}>
            <PreviewPane
              projectId={currentProject.id}
              files={files}
              deploymentSlug={currentProject.deployment?.slug ?? null}
              onResolveError={handleResolveError}
              onExitVersionPreview={() => void handlePreviewVersion(null)}
              onRollbackVersion={(v) => void handleRollbackVersion(v)}
              onDbMutated={() => void refreshDbCount(currentProject.id)}
            />
          </div>

          {activeTab === 'code' && (
            <CodePane
              files={files}
              saving={savingCode}
              onChangeFile={(p, c) => upsertFile(p, c, true)}
              onSaveVersion={handleSaveManualCode}
            />
          )}

          {activeTab === 'database' && (
            <DatabasePane
              projectId={currentProject.id}
              onRecordsChanged={() => void refreshDbCount(currentProject.id)}
            />
          )}
        </div>
      </div>

      {/* Publish Modal */}
      <PublishModal
        open={publishOpen}
        projectName={currentProject.name}
        currentVersion={currentProject.currentVersion}
        deployment={currentProject.deployment}
        publishing={publishing}
        onClose={() => setPublishOpen(false)}
        onPublish={handlePublish}
      />

      {/* Restrained Floating Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 pointer-events-none">
          <div
            className="rounded-lg border px-3.5 py-2 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}
