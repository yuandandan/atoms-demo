import {
  BRIDGE_PREFIX,
  type PreviewErrorInfo,
  type SandboxStateInfo,
  type SelectedElementInfo,
} from '@atoms-demo/shared';
import {
  AlertTriangle,
  Box,
  Cpu,
  Crosshair,
  ExternalLink,
  Loader2,
  Monitor,
  Moon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppDataBridge } from '../../lib/db-bridge';
import { getOwnerToken } from '../../lib/owner-token';
import { trpc } from '../../lib/trpc';
import { type ViewportSize, useWorkspaceStore } from '../../stores/workspace';
import { BuildingCanvas } from '../launchpad/BuildingCanvas';

interface ContainerPreviewPaneProps {
  projectId: string;
  isInitialTemplate?: boolean;
  onResolveError: (err: PreviewErrorInfo) => void;
  onExitVersionPreview: () => void;
  onRollbackVersion: (versionNumber: number) => void;
  onDbMutated?: () => void;
  onSandboxMutated?: () => void;
}

export function ContainerPreviewPane({
  projectId,
  isInitialTemplate = false,
  onResolveError,
  onExitVersionPreview,
  onRollbackVersion,
  onDbMutated,
  onSandboxMutated,
}: ContainerPreviewPaneProps) {
  useAppDataBridge(projectId, onDbMutated);

  const {
    viewport,
    setViewport,
    selectMode,
    setSelectMode,
    setSelectedElement,
    previewErrors,
    pushPreviewError,
    clearPreviewErrors,
    previewNonce,
    bumpPreviewNonce,
    previewingVersion,
    streaming,
    setActiveTab,
  } = useWorkspaceStore();

  const [sandboxState, setSandboxState] = useState<SandboxStateInfo | null>(null);
  const [actionBusy, setActionBusy] = useState<'start' | 'pause' | 'stop' | 'restart' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [manualPeekPreview, setManualPeekPreview] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const state = await trpc.sandbox.status.query({
        projectId,
        ownerToken: getOwnerToken(),
        includeStats: true,
      });
      setSandboxState(state);
    } catch {
      // ignore transient network errors
    }
  }, [projectId]);

  useEffect(() => {
    setSandboxState(null);
    setActionError(null);
    setManualPeekPreview(false);
    void fetchStatus();
  }, [fetchStatus]);

  // Poll faster when running/creating/streaming, slower when paused/stopped
  const currentStatus = sandboxState?.status ?? 'creating';
  useEffect(() => {
    const intervalMs =
      streaming.active || currentStatus === 'running' || currentStatus === 'creating'
        ? 4000
        : 12000;
    const timer = window.setInterval(() => void fetchStatus(), intervalMs);
    return () => window.clearInterval(timer);
  }, [fetchStatus, currentStatus, streaming.active]);

  // Refresh container status as soon as an Agent run completes
  const prevStreamingRef = useRef(streaming.active);
  useEffect(() => {
    if (prevStreamingRef.current && !streaming.active) {
      void fetchStatus();
    }
    prevStreamingRef.current = streaming.active;
  }, [streaming.active, fetchStatus]);

  useEffect(() => {
    if (streaming.active && isInitialTemplate) {
      setManualPeekPreview(false);
    }
  }, [streaming.active, isInitialTemplate]);

  // Broadcast Select Element mode to the container iframe
  useEffect(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        {
          prefix: BRIDGE_PREFIX,
          type: 'TOGGLE_SELECT_MODE',
          enabled: selectMode,
        },
        '*',
      );
    } catch {
      // ignore
    }
  }, [selectMode]);

  // Listen for postMessage events from src/lib/preview-bridge.ts inside container iframe
  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      const payload = event.data;
      if (!payload || payload.prefix !== BRIDGE_PREFIX) return;

      if (payload.type === 'RUNTIME_ERROR' && payload.error) {
        pushPreviewError(payload.error as PreviewErrorInfo);
      } else if (payload.type === 'ELEMENT_SELECTED' && payload.info) {
        setSelectedElement(payload.info as SelectedElementInfo);
        setSelectMode(false);
      } else if (payload.type === 'SELECT_MODE_CANCELLED') {
        setSelectMode(false);
      } else if (payload.type === 'BRIDGE_READY' && selectMode) {
        iframeRef.current?.contentWindow?.postMessage(
          { prefix: BRIDGE_PREFIX, type: 'TOGGLE_SELECT_MODE', enabled: true },
          '*',
        );
      }
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [pushPreviewError, selectMode, setSelectMode, setSelectedElement]);

  async function runLifecycleAction(action: 'start' | 'pause' | 'stop' | 'restart') {
    setActionBusy(action);
    setActionError(null);
    const ownerToken = getOwnerToken();
    try {
      let nextState: SandboxStateInfo;
      if (action === 'start') {
        nextState = await trpc.sandbox.start.mutate({ projectId, ownerToken });
        bumpPreviewNonce();
      } else if (action === 'pause') {
        nextState = await trpc.sandbox.pause.mutate({ projectId, ownerToken });
      } else if (action === 'stop') {
        nextState = await trpc.sandbox.stop.mutate({ projectId, ownerToken });
      } else {
        nextState = await trpc.sandbox.restart.mutate({ projectId, ownerToken });
        bumpPreviewNonce();
      }
      setSandboxState(nextState);
      onSandboxMutated?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '容器操作失败');
    } finally {
      setActionBusy(null);
    }
  }

  const viewportOptions: Array<{ key: ViewportSize; label: string; icon: typeof Monitor }> = [
    { key: 'desktop', label: '桌面端', icon: Monitor },
    { key: 'tablet', label: '平板', icon: Tablet },
    { key: 'mobile', label: '手机', icon: Smartphone },
  ];

  const frameWidthClass =
    viewport === 'mobile'
      ? 'w-[390px] max-w-full'
      : viewport === 'tablet'
        ? 'w-[768px] max-w-full'
        : 'w-full';

  const latestError = previewErrors[previewErrors.length - 1] ?? null;
  const showBuildingCanvas = isInitialTemplate && !manualPeekPreview;
  const status = sandboxState?.status ?? 'creating';
  const stats = sandboxState?.stats;
  const limits = sandboxState?.limits ?? { memoryMb: 512, cpus: 1, pidsLimit: 128 };
  const previewSrc = `/sandbox/${projectId}/?v=${previewNonce}`;

  const statusBadge =
    status === 'running'
      ? {
          dot: '#10b981',
          label: stats ? `运行中 · ${Math.round(stats.memoryMb)} MB` : '运行中',
          tooltip: stats
            ? `运行中 · 内存 ${stats.memoryMb}/${stats.memoryLimitMb} MB · CPU ${stats.cpuPercent}%`
            : `运行中 · 空间配额 ${limits.memoryMb} MB`,
          bg: 'var(--status-success-bg)',
          border: 'var(--status-success-border)',
          color: 'var(--status-success)',
        }
      : status === 'paused'
        ? {
            dot: '#f59e0b',
            label: '已暂停',
            tooltip: stats
              ? `已暂停 · 内存 ${stats.memoryMb}/${stats.memoryLimitMb} MB · CPU 0%`
              : '已暂停 · 点击唤醒快速恢复',
            bg: 'var(--status-warning-bg)',
            border: 'var(--status-warning-border)',
            color: 'var(--status-warning)',
          }
        : status === 'creating'
          ? {
              dot: '#3b82f6',
              label: '正在启动...',
              tooltip: '正在准备专属云端运行空间',
              bg: 'var(--focus-soft)',
              border: 'var(--focus-ring)',
              color: 'var(--focus-ring)',
            }
          : status === 'stopped'
            ? {
                dot: '#71717a',
                label: '已休眠',
                tooltip: '已进入省电休眠，不占用运行内存，代码与数据完整保留',
                bg: 'var(--bg-subtle)',
                border: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }
            : status === 'error'
              ? {
                  dot: '#ef4444',
                  label: '运行异常',
                  tooltip: '应用暂时停止响应，点击唤醒重新启动',
                  bg: 'var(--status-danger-bg)',
                  border: 'var(--status-danger-border)',
                  color: 'var(--status-danger)',
                }
              : {
                  dot: '#a1a1aa',
                  label: '未启动',
                  tooltip: '应用尚未启动，点击唤醒即可预览',
                  bg: 'var(--bg-subtle)',
                  border: 'var(--border-subtle)',
                  color: 'var(--text-muted)',
                };

  return (
    <div
      data-testid="container-preview-pane"
      className="h-full flex flex-col min-w-0 relative"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Container Control & Telemetry Bar */}
      <div
        className="h-10 shrink-0 border-b px-3 flex items-center justify-between gap-2 overflow-x-auto"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Left: Refresh + Viewport Switcher */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              clearPreviewErrors();
              bumpPreviewNonce();
              void fetchStatus();
            }}
            title="刷新预览"
            data-testid="preview-refresh-btn"
            className="h-7 w-7 rounded-md border flex items-center justify-center transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <div
            className="flex items-center p-0.5 rounded-md border"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {viewportOptions.map((opt) => {
              const Icon = opt.icon;
              const active = viewport === opt.key;
              return (
                <button
                  key={opt.key}
                  onClick={() => setViewport(opt.key)}
                  title={opt.label}
                  data-testid={`viewport-${opt.key}`}
                  className="h-6 px-2 rounded flex items-center gap-1 text-[11px] font-medium transition-all cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: active ? 'var(--shadow-xs)' : 'none',
                  }}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Center: Live Telemetry Pill + Quick Container Controls */}
        <div className="flex items-center gap-1.5 min-w-0">
          <div
            data-testid="container-telemetry-pill"
            title={statusBadge.tooltip}
            className="h-7 px-2.5 rounded-full border inline-flex items-center gap-1.5 text-[11px] font-medium tabular-nums whitespace-nowrap"
            style={{
              backgroundColor: statusBadge.bg,
              borderColor: statusBadge.border,
              color: statusBadge.color,
            }}
          >
            {status === 'creating' || actionBusy ? (
              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            ) : (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${status === 'running' ? 'animate-pulse' : ''}`}
                style={{ backgroundColor: statusBadge.dot }}
              />
            )}
            <span>{statusBadge.label}</span>
          </div>

          {status === 'running' && (
            <>
              <button
                type="button"
                data-testid="container-pause-btn"
                disabled={Boolean(actionBusy)}
                onClick={() => void runLifecycleAction('pause')}
                title="暂停运行，随时快速恢复"
                className="h-7 px-2 rounded-md border inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Pause className="w-3 h-3" />
                <span className="hidden xl:inline">暂停</span>
              </button>
              <button
                type="button"
                data-testid="container-stop-btn"
                disabled={Boolean(actionBusy)}
                onClick={() => void runLifecycleAction('stop')}
                title="进入省电休眠，释放运行内存，代码与数据完整保留"
                className="h-7 px-2 rounded-md border inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Moon className="w-3 h-3" />
                <span className="hidden xl:inline">休眠</span>
              </button>
              <button
                type="button"
                data-testid="container-restart-btn"
                disabled={Boolean(actionBusy)}
                onClick={() => void runLifecycleAction('restart')}
                title="重启应用"
                className="h-7 w-7 rounded-md border inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <RotateCw className="w-3 h-3" />
              </button>
            </>
          )}

          {status === 'paused' && (
            <>
              <button
                type="button"
                data-testid="container-wake-bar-btn"
                disabled={Boolean(actionBusy)}
                onClick={() => void runLifecycleAction('start')}
                className="h-7 px-2.5 rounded-md inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer disabled:opacity-50 shrink-0"
                style={{
                  backgroundColor: 'var(--accent-bg)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Play className="w-3 h-3" />
                <span>唤醒</span>
              </button>
              <button
                type="button"
                data-testid="container-stop-btn"
                disabled={Boolean(actionBusy)}
                onClick={() => void runLifecycleAction('stop')}
                title="休眠释放内存"
                className="h-7 px-2 rounded-md border inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer hover:bg-[var(--bg-hover)] disabled:opacity-50 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Moon className="w-3 h-3" />
                <span className="hidden xl:inline">休眠</span>
              </button>
            </>
          )}

          {(status === 'stopped' || status === 'destroyed' || status === 'error') && (
            <button
              type="button"
              data-testid="container-wake-bar-btn"
              disabled={Boolean(actionBusy)}
              onClick={() => void runLifecycleAction('start')}
              className="h-7 px-2.5 rounded-md inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer disabled:opacity-50 shrink-0"
              style={{
                backgroundColor: 'var(--accent-bg)',
                color: 'var(--accent-fg)',
              }}
            >
              <Play className="w-3 h-3" />
              <span>唤醒</span>
            </button>
          )}
        </div>

        {/* Right: Select Element + Open in New Window */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setSelectMode(!selectMode)}
            disabled={status !== 'running'}
            data-testid="select-element-btn"
            title="在预览页点选任意区域进行定向修改"
            className="h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: selectMode ? 'var(--focus-soft)' : 'var(--bg-surface)',
              borderColor: selectMode ? 'var(--focus-ring)' : 'var(--border-subtle)',
              color: selectMode ? 'var(--focus-ring)' : 'var(--text-secondary)',
            }}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span className="hidden 2xl:inline">{selectMode ? '点选元素中...' : '点选修改'}</span>
          </button>

          <a
            href={`/sandbox/${projectId}/`}
            target="_blank"
            rel="noreferrer"
            title="在新标签页打开预览"
            className="h-7 w-7 rounded-md border flex items-center justify-center transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Version Preview Banner */}
      {previewingVersion !== null && (
        <div
          className="shrink-0 px-3.5 py-2 border-b flex items-center justify-between gap-2 text-[12px]"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning)',
          }}
        >
          <span className="font-medium">
            正在只读查看历史快照 <span className="font-mono">v{previewingVersion}</span>
            （回滚后将同步至容器）
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={onExitVersionPreview}
              className="h-6 px-2.5 rounded border text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              返回最新
            </button>
            <button
              onClick={() => onRollbackVersion(previewingVersion)}
              className="h-6 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-bg)',
                color: 'var(--accent-fg)',
              }}
            >
              <RotateCcw className="w-3 h-3" />
              回滚到此版本
            </button>
          </div>
        </div>
      )}

      {/* Main Preview Canvas */}
      <div className="flex-1 min-h-0 p-3 flex justify-center overflow-hidden relative">
        <div
          className={`${frameWidthClass} h-full rounded-xl border overflow-hidden transition-all duration-200 relative`}
          style={{
            borderColor: selectMode ? 'var(--focus-ring)' : 'var(--border-subtle)',
            boxShadow: 'var(--shadow-sm)',
            backgroundColor:
              status === 'running' && !showBuildingCanvas ? '#ffffff' : 'var(--bg-surface)',
          }}
        >
          {/* Running Container Live Iframe */}
          {status === 'running' && (
            <iframe
              ref={iframeRef}
              key={`${projectId}-${previewNonce}`}
              data-testid="container-preview-iframe"
              title="Atoms Docker Container Preview"
              src={previewSrc}
              className="w-full h-full border-0 bg-white block"
            />
          )}

          {/* Booting State */}
          {!showBuildingCanvas && status === 'creating' && (
            <div
              data-testid="container-booting-canvas"
              className="h-full flex flex-col items-center justify-center p-8 text-center"
              style={{ backgroundColor: 'var(--bg-canvas)' }}
            >
              <div
                className="w-12 h-12 rounded-2xl border flex items-center justify-center mb-4"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  boxShadow: 'var(--shadow-sm)',
                }}
              >
                <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--focus-ring)' }} />
              </div>
              <h3
                className="text-[15px] font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                正在启动应用预览...
              </h3>
              <p
                className="mt-1.5 text-[12.5px] max-w-sm"
                style={{ color: 'var(--text-secondary)' }}
              >
                正在准备专属云端运行空间并加载应用，通常需要 2–3 秒。
              </p>
            </div>
          )}

          {/* Paused / Stopped / Destroyed / Error Architectural Sleep Canvas */}
          {!showBuildingCanvas &&
            (status === 'paused' ||
              status === 'stopped' ||
              status === 'destroyed' ||
              status === 'error') && (
              <div
                data-testid="container-sleep-canvas"
                className="h-full flex items-center justify-center p-6 overflow-y-auto"
                style={{ backgroundColor: 'var(--bg-canvas)' }}
              >
                <div
                  className="max-w-md w-full rounded-2xl border p-6"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    boxShadow: 'var(--shadow-md)',
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className="w-11 h-11 rounded-xl border flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor:
                          status === 'paused'
                            ? 'var(--status-warning-bg)'
                            : status === 'error'
                              ? 'var(--status-danger-bg)'
                              : 'var(--bg-subtle)',
                        borderColor:
                          status === 'paused'
                            ? 'var(--status-warning-border)'
                            : status === 'error'
                              ? 'var(--status-danger-border)'
                              : 'var(--border-subtle)',
                        color:
                          status === 'paused'
                            ? 'var(--status-warning)'
                            : status === 'error'
                              ? 'var(--status-danger)'
                              : 'var(--text-primary)',
                      }}
                    >
                      {status === 'paused' ? (
                        <Pause className="w-5 h-5" />
                      ) : status === 'error' ? (
                        <AlertTriangle className="w-5 h-5" />
                      ) : status === 'stopped' ? (
                        <Moon className="w-5 h-5" />
                      ) : (
                        <Box className="w-5 h-5" />
                      )}
                    </div>

                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-medium border"
                      style={{
                        backgroundColor: statusBadge.bg,
                        borderColor: statusBadge.border,
                        color: statusBadge.color,
                      }}
                    >
                      {status === 'paused'
                        ? '已暂停'
                        : status === 'stopped'
                          ? '省电休眠'
                          : status === 'destroyed'
                            ? '已休眠'
                            : '需要恢复'}
                    </span>
                  </div>

                  <h3
                    className="mt-4 text-[16px] font-semibold tracking-tight"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {status === 'paused'
                      ? '应用已暂停运行'
                      : status === 'stopped' || status === 'destroyed'
                        ? '应用已进入省电休眠'
                        : '应用暂时停止响应'}
                  </h3>

                  <p
                    className="mt-1.5 text-[12.5px] leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {status === 'paused'
                      ? '应用已暂时挂起以节省运行资源，点击下方按钮可立即恢复实时预览。'
                      : status === 'stopped' || status === 'destroyed'
                        ? '长时间未使用时会自动进入休眠并释放运行内存，你的应用代码和所有数据都完整保留。'
                        : sandboxState?.error ||
                          actionError ||
                          '应用意外中断，点击下方按钮即可重新唤醒恢复运行。'}
                  </p>

                  {actionError && status !== 'error' && (
                    <div
                      className="mt-3 rounded-lg border px-3 py-2 text-[11.5px] font-mono"
                      style={{
                        backgroundColor: 'var(--status-danger-bg)',
                        borderColor: 'var(--status-danger-border)',
                        color: 'var(--status-danger)',
                      }}
                    >
                      {actionError}
                    </div>
                  )}

                  {/* Resource Governance Policy Grid */}
                  <div className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
                    <div
                      title={`工程规格：${limits.cpus} vCPU · ${limits.memoryMb}MB 内存 · ${limits.pidsLimit} 进程上限`}
                      className="rounded-xl border p-2.5"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div
                        className="flex items-center gap-1 font-medium"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Cpu className="w-3 h-3" />
                        <span>空间配额</span>
                      </div>
                      <div
                        className="mt-1 font-semibold tabular-nums"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        独立运行 · {limits.memoryMb}MB 内存
                      </div>
                    </div>
                    <div
                      title={`闲置 ${Math.round((sandboxState?.idleDestroyAfterSec ?? 1800) / 60)} 分钟自动清理实例（代码与数据永久保留）`}
                      className="rounded-xl border p-2.5"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div
                        className="flex items-center gap-1 font-medium"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>省电策略</span>
                      </div>
                      <div
                        className="mt-1 font-semibold tabular-nums"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {Math.round((sandboxState?.idlePauseAfterSec ?? 180) / 60)} 分钟暂停 ·{' '}
                        {Math.round((sandboxState?.idleStopAfterSec ?? 300) / 60)} 分钟休眠 ·
                        随时唤醒
                      </div>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="mt-5 flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="wake-container-btn"
                      disabled={Boolean(actionBusy)}
                      onClick={() => void runLifecycleAction('start')}
                      className="flex-1 h-9 px-4 rounded-xl text-[13px] font-medium inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--accent-bg)',
                        color: 'var(--accent-fg)',
                      }}
                    >
                      {actionBusy === 'start' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>正在唤醒预览...</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          <span>立即唤醒预览</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('terminal')}
                      className="h-9 px-3.5 rounded-xl border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>查看运行日志</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

          {/* Building Canvas during initial generation */}
          {showBuildingCanvas && (
            <BuildingCanvas
              isStreaming={streaming.active}
              stage={streaming.stage}
              stageLabel={streaming.stageLabel}
              startedAt={streaming.startedAt}
              steps={streaming.steps}
              onPeekPreview={() => setManualPeekPreview(true)}
            />
          )}

          {!showBuildingCanvas && isInitialTemplate && streaming.active && (
            <button
              type="button"
              onClick={() => setManualPeekPreview(false)}
              className="absolute bottom-3.5 right-3.5 z-20 h-7 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer shadow-sm"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <Sparkles className="w-3 h-3" style={{ color: 'var(--focus-ring)' }} />
              <span>返回构建画布</span>
            </button>
          )}
        </div>
      </div>

      {/* Floating Runtime Issue Report & One-Click Resolve Bar */}
      {latestError && (
        <div className="absolute bottom-5 left-5 right-5 z-20 flex justify-center pointer-events-none">
          <div
            data-testid="resolve-error-bar"
            className="pointer-events-auto max-w-2xl w-full rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--status-danger-border)',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  color: 'var(--status-danger)',
                }}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: 'var(--status-danger)' }}
                  >
                    {latestError.source === 'compile' ? '页面构建报错' : '页面运行报错'}
                  </span>
                  {previewErrors.length > 1 && (
                    <span
                      className="text-[10.5px] font-mono"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      +{previewErrors.length - 1} more
                    </span>
                  )}
                </div>
                <p
                  className="text-[12px] font-mono truncate mt-0.5"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {latestError.message}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={clearPreviewErrors}
                title="忽略此报错"
                className="h-7 w-7 rounded-md flex items-center justify-center cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onResolveError(latestError)}
                disabled={streaming.active}
                data-testid="resolve-btn"
                className="h-7 px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-bg)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Wrench className="w-3 h-3" />
                <span>一键修复</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
