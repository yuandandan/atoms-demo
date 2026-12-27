import type { ContainerStatus } from '@atoms-demo/shared';
import { ArrowDownToLine, Play, RefreshCw, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getOwnerToken } from '../../lib/owner-token';
import { trpc } from '../../lib/trpc';

interface TerminalPaneProps {
  projectId: string;
  onStatusChanged?: () => void;
}

export function TerminalPane({ projectId, onStatusChanged }: TerminalPaneProps) {
  const [logs, setLogs] = useState('');
  const [status, setStatus] = useState<ContainerStatus>('stopped');
  const [loading, setLoading] = useState(true);
  const [waking, setWaking] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [clearedPrefixLen, setClearedPrefixLen] = useState(0);
  const scrollRef = useRef<HTMLPreElement>(null);

  const fetchLogs = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await trpc.sandbox.logs.query({
          projectId,
          ownerToken: getOwnerToken(),
          tail: 250,
        });
        setLogs(res.logs);
        setStatus(res.status);
      } catch {
        // ignore transient error
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    setClearedPrefixLen(0);
    void fetchLogs(false);
    const interval = window.setInterval(() => void fetchLogs(true), 3000);
    return () => window.clearInterval(interval);
  }, [fetchLogs]);

  const visibleLogs =
    clearedPrefixLen > 0 && logs.length >= clearedPrefixLen ? logs.slice(clearedPrefixLen) : logs;

  const visibleLogLen = visibleLogs.length;

  useEffect(() => {
    if (!autoFollow || visibleLogLen < 0) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visibleLogLen, autoFollow]);

  async function handleWake() {
    setWaking(true);
    try {
      await trpc.sandbox.start.mutate({ projectId, ownerToken: getOwnerToken() });
      await fetchLogs(false);
      onStatusChanged?.();
    } finally {
      setWaking(false);
    }
  }

  const statusColor =
    status === 'running'
      ? '#34d399'
      : status === 'paused'
        ? '#fbbf24'
        : status === 'creating'
          ? '#60a5fa'
          : '#a1a1aa';

  const statusText =
    status === 'running'
      ? '运行中'
      : status === 'paused'
        ? '已暂停'
        : status === 'creating'
          ? '启动中'
          : status === 'stopped'
            ? '已休眠'
            : status === 'destroyed'
              ? '未启动'
              : '异常';

  return (
    <div
      data-testid="terminal-pane"
      className="h-full flex flex-col min-w-0"
      style={{ backgroundColor: '#0b0c10', color: '#e4e4e7' }}
    >
      {/* Terminal Top Bar */}
      <div
        className="h-10 shrink-0 px-3.5 border-b flex items-center justify-between gap-2"
        style={{
          backgroundColor: '#12131a',
          borderColor: 'rgba(255,255,255,0.08)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <TerminalIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span
            className="text-[12.5px] font-medium text-zinc-100 truncate"
            title="项目实时运行日志"
          >
            运行日志
          </span>
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium shrink-0"
            style={{
              backgroundColor: 'rgba(255,255,255,0.06)',
              color: statusColor,
            }}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${status === 'running' ? 'animate-pulse' : ''}`}
              style={{ backgroundColor: statusColor }}
            />
            {statusText}
          </span>
          <span
            className="hidden lg:inline text-[11px] font-mono text-zinc-500 truncate"
            title="当前项目运行标识"
          >
            · {projectId.slice(0, 12)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(status === 'stopped' || status === 'paused' || status === 'destroyed') && (
            <button
              type="button"
              disabled={waking}
              onClick={() => void handleWake()}
              className="h-7 px-2.5 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
              <span>{waking ? '唤醒中...' : '唤醒应用'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setAutoFollow((v) => !v)}
            title={autoFollow ? '自动滚动到最新日志已开启' : '自动滚动到最新日志已关闭'}
            className={`h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
              autoFollow
                ? 'bg-blue-500/15 border-blue-500/35 text-blue-300'
                : 'bg-white/5 border-white/10 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <ArrowDownToLine className="w-3 h-3" />
            <span className="hidden sm:inline">跟随最新</span>
          </button>
          <button
            type="button"
            onClick={() => setClearedPrefixLen(logs.length)}
            title="清空当前显示"
            className="h-7 w-7 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void fetchLogs(false)}
            title="刷新运行日志"
            className="h-7 w-7 rounded-md border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Monospace Log Viewport */}
      <pre
        ref={scrollRef}
        data-testid="terminal-log-output"
        onScroll={(e) => {
          const el = e.currentTarget;
          const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
          if (!nearBottom && autoFollow) setAutoFollow(false);
        }}
        className="flex-1 min-h-0 overflow-auto p-4 m-0 font-mono text-[12px] leading-[1.65] whitespace-pre-wrap break-all trace-scroll"
        style={{ color: '#d4d4d8' }}
      >
        {visibleLogs.trim() ? (
          visibleLogs
        ) : (
          <span className="text-zinc-500">
            {status === 'running'
              ? '应用正在运行，等待日志输出...'
              : `当前状态：${statusText}。唤醒应用后将实时显示服务与编译日志。`}
          </span>
        )}
      </pre>
    </div>
  );
}
