import type { MessageStep } from '@atoms-demo/shared';
import { CheckCircle2, Eye, FileCode2, Loader2, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AtomOrbitEmblem } from './AtomOrbitEmblem';

interface BuildingCanvasProps {
  isStreaming: boolean;
  stage: 'planner' | 'engineer' | null;
  stageLabel: string;
  startedAt: number | null;
  steps: MessageStep[];
  onPeekPreview: () => void;
}

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

/**
 * Theme-adaptive AI Live Building Canvas shown in the right PreviewPane during initial build
 * before the first real generated app is ready in Sandpack (eliminating the jarring blank white card).
 */
export function BuildingCanvas({
  isStreaming,
  stage,
  stageLabel,
  startedAt,
  steps,
  onPeekPreview,
}: BuildingCanvasProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isStreaming || !startedAt) {
      setElapsedMs(0);
      return;
    }
    const tick = () => setElapsedMs(Date.now() - startedAt);
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [isStreaming, startedAt]);

  // Collect real-time file write/edit pills from live tool steps
  const liveFiles = useMemo(() => {
    const map = new Map<string, { path: string; status: 'running' | 'success' | 'error' }>();
    for (const step of steps) {
      if (step.type === 'tool' && step.filePath) {
        map.set(step.filePath, {
          path: step.filePath,
          status: step.status,
        });
      }
    }
    return Array.from(map.values());
  }, [steps]);

  const stageTitle = isStreaming
    ? stage === 'planner'
      ? 'Planner 正在拆解应用架构与数据模型'
      : stage === 'engineer'
        ? 'Engineer 正在编写多文件代码与样式'
        : stageLabel || '正在连接智能体引擎...'
    : '工作区画布已准备就绪';

  const stageSubtitle = isStreaming
    ? '首个业务文件生成并编译完成后，将自动无缝切入实时交互预览'
    : '在左侧输入你的应用想法，AI 将实时生成多文件代码与可交互预览';

  return (
    <div
      data-testid="building-canvas"
      className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 overflow-hidden transition-opacity duration-300"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Theme-Adaptive Atmospheric Backdrop */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute inset-0 launchpad-dot-grid opacity-80" />
        <div
          className="lp-orb-a absolute -top-20 left-[15%] w-[360px] h-[360px] rounded-full blur-[90px]"
          style={{ background: 'var(--lp-orb-1)' }}
        />
        <div
          className="lp-orb-b absolute bottom-[-60px] right-[12%] w-[340px] h-[340px] rounded-full blur-[90px]"
          style={{ background: 'var(--lp-orb-2)' }}
        />
      </div>

      {/* Top-Right Manual Peek Toggle */}
      <div className="absolute top-3.5 right-3.5 z-20">
        <button
          type="button"
          data-testid="peek-preview-btn"
          onClick={onPeekPreview}
          className="h-7 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
          style={{
            backgroundColor: 'var(--lp-surface-glass)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>查看当前预览</span>
        </button>
      </div>

      {/* Centered Live Status Card */}
      <div
        className="relative z-10 w-full max-w-[460px] rounded-2xl border p-6 text-center backdrop-blur-md"
        style={{
          backgroundColor: 'var(--lp-card-bg)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-md)',
        }}
      >
        <div className="flex justify-center">
          <AtomOrbitEmblem size="md" active={isStreaming} interactive={false} />
        </div>

        {/* Active Stage Pill */}
        <div className="mt-4 flex items-center justify-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: isStreaming ? 'var(--focus-soft)' : 'var(--bg-subtle)',
              borderColor: isStreaming ? 'var(--focus-ring)' : 'var(--border-subtle)',
              color: isStreaming ? 'var(--focus-ring)' : 'var(--text-secondary)',
            }}
          >
            {isStreaming ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            <span>
              {isStreaming
                ? stage === 'planner'
                  ? 'Planner · 架构规划'
                  : stage === 'engineer'
                    ? 'Engineer · 实时编码'
                    : 'AI Studio · 启动中'
                : 'Atoms Live Sandbox'}
            </span>
          </span>

          {isStreaming && elapsedMs > 0 && (
            <span
              className="font-mono text-[11px] tabular-nums"
              style={{ color: 'var(--text-muted)' }}
            >
              {formatElapsed(elapsedMs)}
            </span>
          )}
        </div>

        <h3
          className="mt-3 text-[16px] font-semibold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          {stageTitle}
        </h3>
        <p
          className="mt-1.5 text-[12.5px] leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          {stageSubtitle}
        </p>

        {/* Smooth Shimmer Progress Bar when Streaming */}
        {isStreaming && (
          <div
            className="mt-4 h-1.5 w-full rounded-full overflow-hidden relative"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <div
              className="lp-shimmer-bar absolute inset-y-0 left-0 w-2/5 rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, transparent, var(--lp-hero-grad-from), var(--lp-hero-grad-via), transparent)',
              }}
            />
          </div>
        )}

        {/* Real-Time Generated File Capsules */}
        {liveFiles.length > 0 && (
          <div
            className="mt-4 pt-3.5 border-t text-left"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="text-[11px] font-medium mb-2 flex items-center justify-between"
              style={{ color: 'var(--text-muted)' }}
            >
              <span>实时文件进度</span>
              <span className="font-mono tabular-nums">{liveFiles.length} 个文件</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {liveFiles.map((f) => (
                <span
                  key={f.path}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor:
                      f.status === 'running' ? 'var(--focus-ring)' : 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {f.status === 'running' ? (
                    <Loader2
                      className="w-3 h-3 animate-spin shrink-0"
                      style={{ color: 'var(--focus-ring)' }}
                    />
                  ) : f.status === 'success' ? (
                    <CheckCircle2
                      className="w-3 h-3 shrink-0"
                      style={{ color: 'var(--status-success)' }}
                    />
                  ) : (
                    <FileCode2
                      className="w-3 h-3 shrink-0"
                      style={{ color: 'var(--status-danger)' }}
                    />
                  )}
                  <span className="truncate max-w-[180px]">{f.path}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
