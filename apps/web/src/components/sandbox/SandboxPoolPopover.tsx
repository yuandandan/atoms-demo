import type {
  ContainerStatus,
  DeployMode,
  DeploymentStatus,
  SandboxMode,
  SandboxPoolSummary,
  SandboxStateInfo,
} from '@atoms-demo/shared';
import {
  Box,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  Globe,
  Loader2,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getOwnerToken } from '../../lib/owner-token';
import { trpc } from '../../lib/trpc';
import { useWorkspaceStore } from '../../stores/workspace';

interface SandboxPoolPopoverProps {
  currentProjectId?: string | null;
  onSelectProject: (projectId: string) => void;
  onPoolMutated?: () => void;
}

interface OwnedDeploymentItem {
  id: string;
  projectId: string;
  projectName: string;
  sandboxMode: SandboxMode;
  currentVersion: number;
  slug: string;
  versionNumber: number;
  status: DeploymentStatus;
  deployMode: DeployMode;
  runtime: SandboxStateInfo | null;
  publishedAt: string;
  updatedAt: string;
}

type PopoverTab = 'spaces' | 'deployments';

const STATUS_META: Record<
  ContainerStatus,
  { label: string; dotColor: string; bg: string; text: string }
> = {
  creating: {
    label: '启动中',
    dotColor: '#3b82f6',
    bg: 'var(--focus-soft)',
    text: 'var(--focus-ring)',
  },
  running: {
    label: '运行中',
    dotColor: '#10b981',
    bg: 'var(--status-success-bg)',
    text: 'var(--status-success)',
  },
  paused: {
    label: '已暂停',
    dotColor: '#f59e0b',
    bg: 'var(--status-warning-bg)',
    text: 'var(--status-warning)',
  },
  stopped: {
    label: '已休眠',
    dotColor: '#71717a',
    bg: 'var(--bg-subtle)',
    text: 'var(--text-secondary)',
  },
  destroyed: {
    label: '已回收',
    dotColor: '#a1a1aa',
    bg: 'var(--bg-subtle)',
    text: 'var(--text-muted)',
  },
  error: {
    label: '异常',
    dotColor: '#ef4444',
    bg: 'var(--status-danger-bg)',
    text: 'var(--status-danger)',
  },
};

function formatIdleAgo(iso?: string): string {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 15) return '刚刚活跃';
  if (diffSec < 60) return `${diffSec} 秒前活跃`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} 分钟前活跃`;
  return `${Math.floor(mins / 60)} 小时前活跃`;
}

export function SandboxPoolPopover({
  currentProjectId,
  onSelectProject,
  onPoolMutated,
}: SandboxPoolPopoverProps) {
  const systemConfig = useWorkspaceStore((s) => s.systemConfig);
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PopoverTab>('spaces');
  const [pool, setPool] = useState<SandboxPoolSummary | null>(null);
  const [deployments, setDeployments] = useState<OwnedDeploymentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const fetchAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const ownerToken = getOwnerToken();
    try {
      const [poolData, depData] = await Promise.all([
        trpc.sandbox.pool.query({ ownerToken }).catch(() => null),
        trpc.deployment.list.query({ ownerToken }).catch(() => null),
      ]);
      if (poolData) setPool(poolData);
      if (depData) setDeployments(depData);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll(true);
    const interval = window.setInterval(() => void fetchAll(true), open ? 4000 : 15000);
    return () => window.clearInterval(interval);
  }, [fetchAll, open]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  async function runDevAction(
    itemKey: string,
    projectId: string,
    action: 'start' | 'pause' | 'stop' | 'destroy',
  ) {
    setBusyMap((prev) => ({ ...prev, [itemKey]: true }));
    const ownerToken = getOwnerToken();
    try {
      if (action === 'start') await trpc.sandbox.start.mutate({ projectId, ownerToken });
      else if (action === 'pause') await trpc.sandbox.pause.mutate({ projectId, ownerToken });
      else if (action === 'stop') await trpc.sandbox.stop.mutate({ projectId, ownerToken });
      else await trpc.sandbox.destroy.mutate({ projectId, ownerToken });
      await fetchAll(true);
      onPoolMutated?.();
    } finally {
      setBusyMap((prev) => ({ ...prev, [itemKey]: false }));
    }
  }

  async function runProdAction(
    itemKey: string,
    slug: string,
    action: 'start' | 'stop' | 'destroy',
  ) {
    setBusyMap((prev) => ({ ...prev, [itemKey]: true }));
    const ownerToken = getOwnerToken();
    try {
      if (action === 'start') await trpc.sandbox.prodStart.mutate({ slug, ownerToken });
      else if (action === 'stop') await trpc.sandbox.prodStop.mutate({ slug, ownerToken });
      else await trpc.sandbox.prodDestroy.mutate({ slug, ownerToken });
      await fetchAll(true);
      onPoolMutated?.();
    } finally {
      setBusyMap((prev) => ({ ...prev, [itemKey]: false }));
    }
  }

  async function runDeploymentAction(
    dep: OwnedDeploymentItem,
    action: 'pause' | 'resume' | 'unpublish',
  ) {
    if (
      action === 'pause' &&
      !window.confirm(
        `确定暂停「${dep.projectName}」的对外访问吗？暂停后访客将看到「暂不开放」提示页，随时可恢复上线。`,
      )
    ) {
      return;
    }
    if (
      action === 'unpublish' &&
      !window.confirm(
        `确定取消发布「${dep.projectName}」吗？线上链接将失效，你的项目代码和编辑区数据不会受影响。`,
      )
    ) {
      return;
    }

    const busyKey = `dep:${dep.projectId}`;
    setBusyMap((prev) => ({ ...prev, [busyKey]: true }));
    const ownerToken = getOwnerToken();
    try {
      if (action === 'pause') {
        await trpc.deployment.pause.mutate({ projectId: dep.projectId, ownerToken });
      } else if (action === 'resume') {
        await trpc.deployment.resume.mutate({ projectId: dep.projectId, ownerToken });
      } else {
        await trpc.deployment.unpublish.mutate({ projectId: dep.projectId, ownerToken });
      }
      await fetchAll(true);
      onPoolMutated?.();
    } finally {
      setBusyMap((prev) => ({ ...prev, [busyKey]: false }));
    }
  }

  async function handleCopyLink(dep: OwnedDeploymentItem) {
    const path = dep.deployMode === 'container' ? `/app/${dep.slug}/` : `/share/${dep.slug}`;
    const fullUrl = `${window.location.origin}${path}`;
    await navigator.clipboard.writeText(fullUrl).catch(() => {});
    setCopiedSlug(dep.slug);
    window.setTimeout(() => {
      setCopiedSlug((prev) => (prev === dep.slug ? null : prev));
    }, 1800);
  }

  const activeSlots = (pool?.runningCount ?? 0) + (pool?.pausedCount ?? 0);
  const maxRunning = pool?.maxRunning ?? systemConfig?.sandboxLimits.maxRunning ?? 2;
  const liveDeployCount = deployments.filter((d) => d.status === 'live').length;
  const limits = systemConfig?.sandboxLimits ?? {
    memoryMb: 512,
    cpus: 1,
    pidsLimit: 128,
    idlePauseAfterSec: 180,
    idleStopAfterSec: 300,
    idleDestroyAfterSec: 1800,
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        data-testid="sandbox-pool-trigger"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void fetchAll(false);
        }}
        title="管理我的云端运行空间与已上线应用"
        className="h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
        style={{
          backgroundColor: open ? 'var(--bg-hover)' : 'var(--bg-surface)',
          borderColor: open ? 'var(--border-strong)' : 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeSlots > 0 ? 'animate-pulse' : ''}`}
          style={{
            backgroundColor:
              activeSlots >= maxRunning
                ? '#f59e0b'
                : activeSlots > 0 || liveDeployCount > 0
                  ? '#10b981'
                  : 'var(--text-muted)',
          }}
        />
        <Server className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden md:inline">云端空间</span>
        <span
          className="font-mono text-[11px] tabular-nums font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          {activeSlots}/{maxRunning}
        </span>
      </button>

      {open && (
        <div
          data-testid="sandbox-pool-popover"
          className="absolute right-0 mt-1.5 w-[420px] max-w-[calc(100vw-24px)] rounded-xl border p-3 z-50"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--focus-ring)',
                }}
              >
                {activeTab === 'spaces' ? (
                  <Box className="w-3.5 h-3.5" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0">
                <div
                  className="text-[12.5px] font-semibold leading-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  我的云端与发布管理
                </div>
                <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  休眠仅释放内存、访客打开自动唤醒；暂停会关闭对外访问
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void fetchAll(false)}
              title="刷新状态"
              className="h-7 w-7 rounded-lg border flex items-center justify-center cursor-pointer hover:bg-[var(--bg-hover)] shrink-0"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Dual Tabs: 运行空间 / 已上线应用 */}
          <div
            role="tablist"
            className="mt-2.5 grid grid-cols-2 p-0.5 rounded-lg border"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'spaces'}
              data-testid="pool-tab-spaces"
              onClick={() => setActiveTab('spaces')}
              className="h-7 rounded-[6px] px-2 flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-all cursor-pointer"
              style={{
                backgroundColor: activeTab === 'spaces' ? 'var(--bg-surface)' : 'transparent',
                color: activeTab === 'spaces' ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: activeTab === 'spaces' ? 'var(--shadow-xs)' : 'none',
              }}
            >
              <Box className="w-3 h-3" />
              <span>运行空间</span>
              <span
                className="rounded-full px-1.5 py-px font-mono text-[10px] tabular-nums"
                style={{
                  backgroundColor:
                    activeTab === 'spaces' ? 'var(--bg-subtle)' : 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }}
              >
                {activeSlots}/{maxRunning}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'deployments'}
              data-testid="pool-tab-deployments"
              onClick={() => setActiveTab('deployments')}
              className="h-7 rounded-[6px] px-2 flex items-center justify-center gap-1.5 text-[11.5px] font-medium transition-all cursor-pointer"
              style={{
                backgroundColor: activeTab === 'deployments' ? 'var(--bg-surface)' : 'transparent',
                color:
                  activeTab === 'deployments' ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: activeTab === 'deployments' ? 'var(--shadow-xs)' : 'none',
              }}
            >
              <Globe className="w-3 h-3" />
              <span>已上线应用</span>
              <span
                className="rounded-full px-1.5 py-px font-mono text-[10px] tabular-nums"
                style={{
                  backgroundColor:
                    activeTab === 'deployments' ? 'var(--bg-subtle)' : 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }}
              >
                {deployments.length}
              </span>
            </button>
          </div>

          {/* Tab 1: 运行空间 */}
          {activeTab === 'spaces' && (
            <>
              <div
                title={`个人配额：同时运行 ${maxRunning} 个空间 · 单空间 ${limits.memoryMb}MB 内存 · 空闲自动省电休眠`}
                className="mt-2.5 rounded-lg px-2.5 py-2 flex items-center gap-1.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Cpu className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--focus-ring)' }} />
                <span className="truncate">
                  个人配额 {maxRunning} 个活跃空间 · 单空间 {limits.memoryMb}MB ·{' '}
                  {Math.round(limits.idleStopAfterSec / 60)} 分钟空闲休眠
                </span>
              </div>

              <div className="mt-2.5 max-h-72 overflow-y-auto space-y-2 pr-0.5">
                {!pool || pool.items.length === 0 ? (
                  <div
                    className="py-7 text-center rounded-lg border border-dashed text-[12px]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    你当前暂无全栈运行空间
                    <div className="mt-1 text-[11px] opacity-80">
                      在首页选择「全栈应用」创建或发布项目后，将自动分配专属空间
                    </div>
                  </div>
                ) : (
                  pool.items.map((item: SandboxStateInfo) => {
                    const isProd = item.kind === 'prod';
                    const itemKey = isProd
                      ? `prod:${item.slug ?? item.projectId}`
                      : `dev:${item.projectId}`;
                    const meta = STATUS_META[item.status] ?? STATUS_META.stopped;
                    const isCurrent = item.projectId === currentProjectId && !isProd;
                    const isBusy = Boolean(busyMap[itemKey]);
                    const memMb = item.stats?.memoryMb ?? 0;
                    const memLimit = item.stats?.memoryLimitMb ?? item.limits.memoryMb;
                    const memPct =
                      item.status === 'running' || item.status === 'paused'
                        ? Math.min(100, Math.round((memMb / Math.max(1, memLimit)) * 100))
                        : 0;
                    const isDeployPaused = isProd && item.deploymentStatus === 'paused';

                    return (
                      <div
                        key={itemKey}
                        data-testid={`pool-item-${isProd ? `prod-${item.slug}` : item.projectId}`}
                        className="rounded-xl border p-2.5 transition-colors"
                        style={{
                          backgroundColor: isCurrent ? 'var(--bg-subtle)' : 'var(--bg-canvas)',
                          borderColor: isCurrent ? 'var(--border-strong)' : 'var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            title="打开项目工作区"
                            onClick={() => {
                              onSelectProject(item.projectId);
                              setOpen(false);
                            }}
                            className="min-w-0 text-left group cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className="shrink-0 rounded px-1.5 py-px text-[10px] font-medium"
                                style={{
                                  backgroundColor: isProd
                                    ? 'var(--focus-soft)'
                                    : 'var(--status-success-bg)',
                                  color: isProd ? 'var(--focus-ring)' : 'var(--status-success)',
                                }}
                              >
                                {isProd ? '线上实例' : '编辑中'}
                              </span>
                              <span
                                className="text-[12.5px] font-semibold truncate max-w-[170px] group-hover:underline"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {item.projectName || item.projectId.slice(0, 12)}
                              </span>
                              <ExternalLink
                                className="w-3 h-3 opacity-0 group-hover:opacity-70 shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              />
                            </div>
                            <div
                              className="mt-0.5 text-[11px] truncate"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {formatIdleAgo(item.lastActiveAt)}
                            </div>
                          </button>

                          <span
                            className="shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                            style={{
                              backgroundColor: isDeployPaused
                                ? 'var(--status-warning-bg)'
                                : meta.bg,
                              color: isDeployPaused ? 'var(--status-warning)' : meta.text,
                            }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{
                                backgroundColor: isDeployPaused ? '#f59e0b' : meta.dotColor,
                              }}
                            />
                            {isDeployPaused ? '已暂停访问' : meta.label}
                          </span>
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span
                            style={{ color: 'var(--text-secondary)' }}
                            title={
                              item.status === 'running' && item.stats
                                ? `内存 ${item.stats.memoryMb}/${item.stats.memoryLimitMb} MB · CPU ${item.stats.cpuPercent}%`
                                : item.status === 'paused' && item.stats
                                  ? `内存 ${item.stats.memoryMb}/${item.stats.memoryLimitMb} MB · 已暂停`
                                  : '运行内存已完全释放，应用代码与数据完整保留'
                            }
                          >
                            {item.status === 'running' && item.stats
                              ? `内存 ${Math.round(item.stats.memoryMb)} / ${item.stats.memoryLimitMb} MB`
                              : item.status === 'paused' && item.stats
                                ? `内存 ${Math.round(item.stats.memoryMb)} MB · 已冻结`
                                : '未占用内存 · 数据已保留'}
                          </span>
                          <div className="flex items-center gap-1">
                            {isBusy ? (
                              <Loader2
                                className="w-3.5 h-3.5 animate-spin"
                                style={{ color: 'var(--focus-ring)' }}
                              />
                            ) : isProd && item.slug ? (
                              <>
                                {!isDeployPaused && (
                                  <a
                                    href={`/app/${item.slug}/`}
                                    target="_blank"
                                    rel="noreferrer"
                                    title="打开线上访问链接"
                                    className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                                    style={{
                                      borderColor: 'var(--border-subtle)',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    <Globe className="w-2.5 h-2.5" />
                                    访问
                                  </a>
                                )}
                                {item.status === 'running' && (
                                  <button
                                    type="button"
                                    onClick={() => void runProdAction(itemKey, item.slug!, 'stop')}
                                    title="进入省电休眠（释放内存，访客访问时自动唤醒）"
                                    className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-hover)]"
                                    style={{
                                      borderColor: 'var(--border-subtle)',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    <Moon className="w-2.5 h-2.5" />
                                    休眠
                                  </button>
                                )}
                                {item.status !== 'running' && !isDeployPaused && (
                                  <button
                                    type="button"
                                    onClick={() => void runProdAction(itemKey, item.slug!, 'start')}
                                    title="立即唤醒线上空间"
                                    className="px-1.5 py-0.5 rounded text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                                    style={{
                                      backgroundColor: 'var(--accent-bg)',
                                      color: 'var(--accent-fg)',
                                    }}
                                  >
                                    <Play className="w-2.5 h-2.5" />
                                    唤醒
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void runProdAction(itemKey, item.slug!, 'destroy')}
                                  title="清理运行实例（代码与数据保留，访问时自动重建）"
                                  className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
                                  style={{ color: 'var(--status-danger)' }}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            ) : (
                              <>
                                {item.status === 'running' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runDevAction(itemKey, item.projectId, 'pause')
                                      }
                                      title="暂停运行（秒级恢复）"
                                      className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-hover)]"
                                      style={{
                                        borderColor: 'var(--border-subtle)',
                                        color: 'var(--text-secondary)',
                                      }}
                                    >
                                      <Pause className="w-2.5 h-2.5" />
                                      暂停
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runDevAction(itemKey, item.projectId, 'stop')
                                      }
                                      title="进入省电休眠（释放内存，数据完整保留）"
                                      className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-hover)]"
                                      style={{
                                        borderColor: 'var(--border-subtle)',
                                        color: 'var(--text-secondary)',
                                      }}
                                    >
                                      <Moon className="w-2.5 h-2.5" />
                                      休眠
                                    </button>
                                  </>
                                )}
                                {item.status === 'paused' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runDevAction(itemKey, item.projectId, 'start')
                                      }
                                      title="瞬时恢复"
                                      className="px-1.5 py-0.5 rounded text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                                      style={{
                                        backgroundColor: 'var(--accent-bg)',
                                        color: 'var(--accent-fg)',
                                      }}
                                    >
                                      <Play className="w-2.5 h-2.5" />
                                      唤醒
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void runDevAction(itemKey, item.projectId, 'stop')
                                      }
                                      title="休眠释放内存"
                                      className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-hover)]"
                                      style={{
                                        borderColor: 'var(--border-subtle)',
                                        color: 'var(--text-secondary)',
                                      }}
                                    >
                                      <Moon className="w-2.5 h-2.5" />
                                      休眠
                                    </button>
                                  </>
                                )}
                                {(item.status === 'stopped' ||
                                  item.status === 'destroyed' ||
                                  item.status === 'error') && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void runDevAction(itemKey, item.projectId, 'start')
                                    }
                                    title="唤醒空间"
                                    className="px-1.5 py-0.5 rounded text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                                    style={{
                                      backgroundColor: 'var(--accent-bg)',
                                      color: 'var(--accent-fg)',
                                    }}
                                  >
                                    <Play className="w-2.5 h-2.5" />
                                    唤醒
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runDevAction(itemKey, item.projectId, 'destroy')
                                  }
                                  title="清理运行实例（代码与数据完整保留）"
                                  className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
                                  style={{ color: 'var(--status-danger)' }}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {(item.status === 'running' || item.status === 'paused') && (
                          <div
                            className="mt-1.5 h-1 w-full rounded-full overflow-hidden"
                            style={{ backgroundColor: 'var(--bg-active)' }}
                          >
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.max(4, memPct)}%`,
                                backgroundColor:
                                  memPct > 85
                                    ? 'var(--status-danger)'
                                    : item.status === 'paused'
                                      ? 'var(--status-warning)'
                                      : 'var(--status-success)',
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* Tab 2: 已上线应用 (All Published Apps: Lightweight + Fullstack) */}
          {activeTab === 'deployments' && (
            <div
              data-testid="pool-deployments-list"
              className="mt-2.5 max-h-80 overflow-y-auto space-y-2 pr-0.5"
            >
              {deployments.length === 0 ? (
                <div
                  className="py-7 text-center rounded-lg border border-dashed text-[12px]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-muted)',
                  }}
                >
                  你还没有已上线的应用
                  <div className="mt-1 text-[11px] opacity-80">
                    在项目工作台点击右上角「发布」，即可生成公开访问链接并在此统一管理
                  </div>
                </div>
              ) : (
                deployments.map((dep) => {
                  const isPaused = dep.status === 'paused';
                  const isContainer = dep.deployMode === 'container';
                  const hasNewer = dep.currentVersion > dep.versionNumber;
                  const publicPath = isContainer ? `/app/${dep.slug}/` : `/share/${dep.slug}`;
                  const busyKey = `dep:${dep.projectId}`;
                  const isBusy = Boolean(busyMap[busyKey]);
                  const copied = copiedSlug === dep.slug;

                  return (
                    <div
                      key={dep.id}
                      data-testid={`deployed-app-item-${dep.slug}`}
                      className="rounded-xl border p-2.5 space-y-2"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectProject(dep.projectId);
                            setOpen(false);
                          }}
                          className="min-w-0 text-left group cursor-pointer"
                          title="进入项目工作区"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className="shrink-0 rounded px-1.5 py-px text-[10px] font-medium"
                              style={{
                                backgroundColor: isContainer
                                  ? 'var(--status-success-bg)'
                                  : 'var(--bg-subtle)',
                                color: isContainer
                                  ? 'var(--status-success)'
                                  : 'var(--text-secondary)',
                              }}
                            >
                              {isContainer ? '全栈' : '轻量'}
                            </span>
                            <span
                              className="text-[12.5px] font-semibold truncate max-w-[155px] group-hover:underline"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {dep.projectName}
                            </span>
                            <span
                              className="font-mono text-[10px] px-1.5 py-px rounded"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              v{dep.versionNumber}
                            </span>
                            {hasNewer && (
                              <span
                                className="rounded-full px-1.5 py-px text-[9.5px] font-medium"
                                style={{
                                  backgroundColor: 'var(--status-warning-bg)',
                                  color: 'var(--status-warning)',
                                }}
                              >
                                有新版本
                              </span>
                            )}
                          </div>
                          <div
                            className="mt-0.5 text-[10.5px] font-mono truncate max-w-[230px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {publicPath}
                          </div>
                        </button>

                        <span
                          className="shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                          style={{
                            backgroundColor: isPaused
                              ? 'var(--status-warning-bg)'
                              : 'var(--status-success-bg)',
                            color: isPaused ? 'var(--status-warning)' : 'var(--status-success)',
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: isPaused ? '#f59e0b' : '#10b981' }}
                          />
                          {isPaused ? '已暂停访问' : '已上线'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span style={{ color: 'var(--text-muted)' }}>
                          {isPaused
                            ? '访客将看到暂不开放提示页'
                            : isContainer
                              ? dep.runtime?.status === 'running' && dep.runtime.stats
                                ? `运行中 · ${Math.round(dep.runtime.stats.memoryMb)} MB`
                                : '省电待唤醒 · 访问自动启动'
                              : '公开分享链接 · 即开即用'}
                        </span>

                        <div className="flex items-center gap-1 shrink-0">
                          {isBusy ? (
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin"
                              style={{ color: 'var(--focus-ring)' }}
                            />
                          ) : (
                            <>
                              {!isPaused && (
                                <a
                                  href={publicPath}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="打开线上链接"
                                  className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 hover:bg-[var(--bg-hover)]"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  <ExternalLink className="w-2.5 h-2.5" />
                                  打开
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleCopyLink(dep)}
                                title="复制访问链接"
                                className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-hover)]"
                                style={{
                                  borderColor: 'var(--border-subtle)',
                                  color: copied ? 'var(--status-success)' : 'var(--text-secondary)',
                                }}
                              >
                                {copied ? (
                                  <Check className="w-2.5 h-2.5" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                                {copied ? '已复制' : '复制'}
                              </button>
                              {isPaused ? (
                                <button
                                  type="button"
                                  data-testid={`popover-resume-${dep.slug}`}
                                  onClick={() => void runDeploymentAction(dep, 'resume')}
                                  title="恢复对外访问"
                                  className="px-1.5 py-0.5 rounded text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                                  style={{
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success)',
                                  }}
                                >
                                  <Play className="w-2.5 h-2.5" />
                                  恢复
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`popover-pause-${dep.slug}`}
                                  onClick={() => void runDeploymentAction(dep, 'pause')}
                                  title="暂停对外访问"
                                  className="px-1.5 py-0.5 rounded border text-[10.5px] inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--bg-hover)]"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  <Pause className="w-2.5 h-2.5" />
                                  暂停
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`popover-unpublish-${dep.slug}`}
                                onClick={() => void runDeploymentAction(dep, 'unpublish')}
                                title="取消发布（保留项目代码与数据）"
                                className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
                                style={{ color: 'var(--status-danger)' }}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
