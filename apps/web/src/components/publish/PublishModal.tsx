import type {
  DeployMode,
  DeploymentStatus,
  SandboxMode,
  SandboxStateInfo,
} from '@atoms-demo/shared';
import {
  Box,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Pause,
  Play,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { getOwnerToken } from '../../lib/owner-token';
import { trpc } from '../../lib/trpc';

export interface DeploymentSummary {
  slug: string;
  versionNumber: number;
  status: DeploymentStatus;
  deployMode: DeployMode;
  publishedAt: string;
  updatedAt: string;
}

interface PublishModalProps {
  open: boolean;
  projectId: string;
  projectName: string;
  sandboxMode: SandboxMode;
  currentVersion: number;
  deployment: DeploymentSummary | null;
  publishing: boolean;
  onClose: () => void;
  onPublish: () => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onUnpublish: () => Promise<void>;
}

export function PublishModal({
  open,
  projectId,
  projectName,
  sandboxMode,
  currentVersion,
  deployment,
  publishing,
  onClose,
  onPublish,
  onPause,
  onResume,
  onUnpublish,
}: PublishModalProps) {
  const [copied, setCopied] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState<'pause' | 'resume' | 'unpublish' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<SandboxStateInfo | null>(null);

  const isContainerDeploy = deployment
    ? deployment.deployMode === 'container'
    : sandboxMode === 'container';

  useEffect(() => {
    if (!open || !deployment || deployment.deployMode !== 'container') {
      setRuntime(null);
      return;
    }
    let cancelled = false;
    const poll = () => {
      trpc.deployment.get
        .query({ projectId, ownerToken: getOwnerToken() })
        .then((res) => {
          if (!cancelled) setRuntime(res?.runtime ?? null);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, projectId, deployment]);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  if (!open) return null;

  const publicUrl = deployment
    ? deployment.deployMode === 'container'
      ? `${window.location.origin}/app/${deployment.slug}/`
      : `${window.location.origin}/share/${deployment.slug}`
    : '';
  const isOutdated = deployment ? currentVersion > deployment.versionNumber : false;
  const isPaused = deployment?.status === 'paused';

  async function handleCopy() {
    if (!publicUrl) return;
    await navigator.clipboard.writeText(publicUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function runPublish() {
    setError(null);
    try {
      await onPublish();
    } catch (err) {
      setError(err instanceof Error ? err.message : '发布失败，请检查代码构建是否通过');
    }
  }

  async function runLifecycle(action: 'pause' | 'resume' | 'unpublish') {
    if (action === 'pause') {
      if (
        !window.confirm(
          '确定暂停线上访问吗？暂停后访客将看到「暂不开放」提示页，你可以随时恢复上线。',
        )
      ) {
        return;
      }
    }
    if (action === 'unpublish') {
      if (
        !window.confirm(
          '确定取消发布吗？线上访问链接将会失效，你的应用代码和编辑区数据不会受到影响。',
        )
      ) {
        return;
      }
    }

    setError(null);
    setLifecycleBusy(action);
    try {
      if (action === 'pause') await onPause();
      else if (action === 'resume') await onResume();
      else await onUnpublish();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请重试');
    } finally {
      setLifecycleBusy(null);
    }
  }

  // Runtime status badge text
  const statusPill = (() => {
    if (!deployment) return null;
    if (isPaused) {
      return {
        dot: '#f59e0b',
        label: '已暂停访问',
        tooltip: '访客当前无法访问，已释放全部运行资源',
        color: 'var(--status-warning)',
      };
    }
    if (isContainerDeploy) {
      if (!runtime) {
        return {
          dot: '#10b981',
          label: `已上线 · v${deployment.versionNumber}`,
          tooltip: '独立云端托管运行中',
          color: 'var(--status-success)',
        };
      }
      if (runtime.status === 'running') {
        const mem = runtime.stats ? ` · ${Math.round(runtime.stats.memoryMb)} MB` : '';
        return {
          dot: '#10b981',
          label: `运行中${mem} · v${deployment.versionNumber}`,
          tooltip: runtime.stats
            ? `内存 ${runtime.stats.memoryMb}/${runtime.stats.memoryLimitMb} MB · CPU ${runtime.stats.cpuPercent}%`
            : '线上运行中',
          color: 'var(--status-success)',
        };
      }
      return {
        dot: '#3b82f6',
        label: `省电待唤醒 · v${deployment.versionNumber}`,
        tooltip: '当前未占用内存，访客打开链接时秒级自动唤醒',
        color: 'var(--focus-ring)',
      };
    }
    return {
      dot: '#10b981',
      label: `已上线 · v${deployment.versionNumber}`,
      tooltip: '公开访问链接已生效',
      color: 'var(--status-success)',
    };
  })();

  const anyBusy = publishing || lifecycleBusy !== null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(9, 9, 11, 0.55)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        data-testid="publish-modal"
        className="w-full max-w-md rounded-2xl border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {isContainerDeploy ? <Box className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {deployment ? '管理已发布应用' : '发布应用上线'}
                </h2>
              </div>
              <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {projectName} · 当前版本 v{currentVersion}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Banner */}
        <div
          title={
            isContainerDeploy
              ? '发布时自动打包并部署至专属隔离空间（含后端接口与独立数据库），空闲自动休眠'
              : '线上版本与编辑区隔离，随时可控更新'
          }
          className="rounded-xl border p-3.5 flex items-start gap-2.5 text-[12px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{ color: 'var(--status-success)' }}
          />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                {isContainerDeploy ? '独立云端托管' : '线上版本独立保护'}
              </span>
            </div>
            <p className="mt-0.5 leading-relaxed">
              {isContainerDeploy
                ? '独立云端托管 · 无人访问时自动省电休眠，访客打开链接时秒级自动唤醒。'
                : '线上版本与编辑区相互独立，你继续修改不会影响访客当前看到的内容，确认满意后再点「更新线上版本」。'}
            </p>
          </div>
        </div>

        {deployment && statusPill && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <span
                data-testid="publish-status-label"
                title={statusPill.tooltip}
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: statusPill.color }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: statusPill.dot }}
                />
                {statusPill.label}
              </span>
              {isOutdated && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    color: 'var(--status-warning)',
                  }}
                >
                  工作区有新版本 v{currentVersion}
                </span>
              )}
            </div>

            <div
              className="flex items-center gap-1.5 rounded-lg border px-2.5 py-2"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span
                data-testid="publish-public-url"
                className="flex-1 font-mono text-[12px] truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {publicUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {copied ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copied ? '已复制' : '复制'}
              </button>
              <a
                href={publicUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="publish-open-link"
                className="h-7 w-7 rounded-md border flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
                title="新标签打开线上应用"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Lifecycle Governance Actions: Pause / Resume / Unpublish */}
            <div className="flex items-center gap-2 pt-0.5">
              {isPaused ? (
                <button
                  type="button"
                  data-testid="deployment-resume-btn"
                  disabled={anyBusy}
                  onClick={() => void runLifecycle('resume')}
                  className="flex-1 h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--status-success-bg)',
                    borderColor: 'var(--status-success-border)',
                    color: 'var(--status-success)',
                  }}
                >
                  {lifecycleBusy === 'resume' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>恢复上线</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="deployment-pause-btn"
                  disabled={anyBusy}
                  onClick={() => void runLifecycle('pause')}
                  className="flex-1 h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {lifecycleBusy === 'pause' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                  <span>暂停访问</span>
                </button>
              )}

              <button
                type="button"
                data-testid="deployment-unpublish-btn"
                disabled={anyBusy}
                onClick={() => void runLifecycle('unpublish')}
                className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  borderColor: 'var(--status-danger-border)',
                  color: 'var(--status-danger)',
                }}
              >
                {lifecycleBusy === 'unpublish' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>取消发布</span>
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            data-testid="publish-error-box"
            className="rounded-xl border px-3 py-2 text-[11.5px] font-mono whitespace-pre-wrap max-h-32 overflow-y-auto"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              borderColor: 'var(--status-danger-border)',
              color: 'var(--status-danger)',
            }}
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-lg border text-[12.5px] font-medium cursor-pointer"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            关闭
          </button>
          <button
            type="button"
            onClick={() => void runPublish()}
            disabled={anyBusy}
            data-testid="confirm-publish-btn"
            className="h-9 px-4 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-bg)',
              color: 'var(--accent-fg)',
            }}
          >
            {publishing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {publishing
                ? '正在发布...'
                : deployment
                  ? isOutdated
                    ? `更新线上版本（v${currentVersion}）`
                    : '更新线上版本'
                  : '立即发布'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
