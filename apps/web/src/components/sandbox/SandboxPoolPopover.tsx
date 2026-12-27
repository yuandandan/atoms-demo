import type { ContainerStatus, SandboxPoolSummary, SandboxStateInfo } from '@atoms-demo/shared';
import {
  Box,
  Cpu,
  ExternalLink,
  Loader2,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { trpc } from '../../lib/trpc';

interface SandboxPoolPopoverProps {
  currentProjectId?: string | null;
  onSelectProject: (projectId: string) => void;
  onPoolMutated?: () => void;
}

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
  if (diffSec < 60) return `${diffSec}s 前活跃`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m 前活跃`;
  return `${Math.floor(mins / 60)}h 前活跃`;
}

export function SandboxPoolPopover({
  currentProjectId,
  onSelectProject,
  onPoolMutated,
}: SandboxPoolPopoverProps) {
  const [open, setOpen] = useState(false);
  const [pool, setPool] = useState<SandboxPoolSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const menuRef = useRef<HTMLDivElement>(null);

  const fetchPool = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await trpc.sandbox.pool.query();
      setPool(data);
    } catch {
      // ignore transient poll errors
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Periodic lightweight count refresh + faster refresh while open
  useEffect(() => {
    void fetchPool(true);
    const interval = window.setInterval(() => void fetchPool(true), open ? 4000 : 15000);
    return () => window.clearInterval(interval);
  }, [fetchPool, open]);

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

  async function runAction(projectId: string, action: 'start' | 'pause' | 'stop' | 'destroy') {
    setBusyMap((prev) => ({ ...prev, [projectId]: true }));
    try {
      if (action === 'start') await trpc.sandbox.start.mutate({ projectId });
      else if (action === 'pause') await trpc.sandbox.pause.mutate({ projectId });
      else if (action === 'stop') await trpc.sandbox.stop.mutate({ projectId });
      else await trpc.sandbox.destroy.mutate({ projectId });
      await fetchPool(true);
      onPoolMutated?.();
    } finally {
      setBusyMap((prev) => ({ ...prev, [projectId]: false }));
    }
  }

  const activeSlots = (pool?.runningCount ?? 0) + (pool?.pausedCount ?? 0);
  const maxRunning = pool?.maxRunning ?? 2;

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        data-testid="sandbox-pool-trigger"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void fetchPool(false);
        }}
        title="查看全局 Docker 沙箱容器池与 LRU 资源治理状态"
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
                : activeSlots > 0
                  ? '#10b981'
                  : 'var(--text-muted)',
          }}
        />
        <Server className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden md:inline">容器池</span>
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
          className="absolute right-0 mt-1.5 w-[388px] max-w-[calc(100vw-24px)] rounded-xl border p-3 z-50"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          {/* Header */}
          <div
            className="flex items-center justify-between gap-2 pb-2.5 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--focus-ring)',
                }}
              >
                <Box className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    云端隔离容器池
                  </span>
                  <span
                    className="rounded-full px-1.5 py-px font-mono text-[10.5px] tabular-nums"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {activeSlots}/{maxRunning} 活跃
                  </span>
                </div>
                <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  超出并发上限时按 LRU 自动休眠最久未用容器
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void fetchPool(false)}
              title="刷新容器池状态"
              className="h-7 w-7 rounded-lg border flex items-center justify-center cursor-pointer hover:bg-[var(--bg-hover)] shrink-0"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Governance Policy Strip */}
          <div
            className="mt-2.5 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-[10.5px] font-mono"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="inline-flex items-center gap-1">
              <Cpu className="w-3 h-3" style={{ color: 'var(--focus-ring)' }} />
              0.5C · 256MB · 64 PIDs
            </span>
            <span style={{ color: 'var(--text-muted)' }}>3m暂停 · 5m休眠 · 30m回收</span>
          </div>

          {/* Container List */}
          <div className="mt-2.5 max-h-72 overflow-y-auto space-y-2 pr-0.5">
            {!pool || pool.items.length === 0 ? (
              <div
                className="py-7 text-center rounded-lg border border-dashed text-[12px]"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                当前暂无已创建的 Docker 容器实例
                <div className="mt-1 text-[11px] opacity-80">
                  在启动台选择「云端容器」创建项目即可自动分配隔离容器
                </div>
              </div>
            ) : (
              pool.items.map((item: SandboxStateInfo) => {
                const meta = STATUS_META[item.status] ?? STATUS_META.stopped;
                const isCurrent = item.projectId === currentProjectId;
                const isBusy = Boolean(busyMap[item.projectId]);
                const memMb = item.stats?.memoryMb ?? 0;
                const memLimit = item.stats?.memoryLimitMb ?? item.limits.memoryMb;
                const memPct =
                  item.status === 'running' || item.status === 'paused'
                    ? Math.min(100, Math.round((memMb / Math.max(1, memLimit)) * 100))
                    : 0;

                return (
                  <div
                    key={item.projectId}
                    data-testid={`pool-item-${item.projectId}`}
                    className="rounded-xl border p-2.5 transition-colors"
                    style={{
                      backgroundColor: isCurrent ? 'var(--bg-subtle)' : 'var(--bg-canvas)',
                      borderColor: isCurrent ? 'var(--border-strong)' : 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(item.projectId);
                          setOpen(false);
                        }}
                        className="min-w-0 text-left group cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className="text-[12.5px] font-semibold truncate max-w-[180px] group-hover:underline"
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
                          className="mt-0.5 text-[10.5px] font-mono truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {item.containerName} · {formatIdleAgo(item.lastActiveAt)}
                        </div>
                      </button>

                      <span
                        className="shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          backgroundColor: meta.bg,
                          color: meta.text,
                        }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: meta.dotColor }}
                        />
                        {meta.label}
                      </span>
                    </div>

                    {/* Memory telemetry bar */}
                    <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums">
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {item.status === 'running' && item.stats
                          ? `${item.stats.memoryMb}/${item.stats.memoryLimitMb} MB · ${item.stats.cpuPercent}% CPU`
                          : item.status === 'paused' && item.stats
                            ? `${item.stats.memoryMb}/${item.stats.memoryLimitMb} MB · 0% CPU`
                            : '0 MB · 内存已 100% 释放'}
                      </span>
                      <div className="flex items-center gap-1">
                        {isBusy ? (
                          <Loader2
                            className="w-3.5 h-3.5 animate-spin"
                            style={{ color: 'var(--focus-ring)' }}
                          />
                        ) : (
                          <>
                            {item.status === 'running' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void runAction(item.projectId, 'pause')}
                                  title="暂停容器（CPU 0%，毫秒唤醒）"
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
                                  onClick={() => void runAction(item.projectId, 'stop')}
                                  title="休眠容器（释放 100% 内存）"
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
                                  onClick={() => void runAction(item.projectId, 'start')}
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
                                  onClick={() => void runAction(item.projectId, 'stop')}
                                  title="深度休眠（释放内存）"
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
                                onClick={() => void runAction(item.projectId, 'start')}
                                title="唤醒容器"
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
                              onClick={() => void runAction(item.projectId, 'destroy')}
                              title="销毁容器实例（保留项目源码与数据库）"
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
        </div>
      )}
    </div>
  );
}
