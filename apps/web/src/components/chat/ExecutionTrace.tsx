import type { ImageSearchResult, MessageStep } from '@atoms-demo/shared';
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Compass,
  Copy,
  FileCode2,
  FileDiff,
  FileText,
  FileX2,
  FolderTree,
  Image as ImageIcon,
  Loader2,
  Minimize2,
  Terminal,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MarkdownText } from './MarkdownText';
import { formatDuration, formatLiveElapsed, formatStepDuration } from './format-time';

interface ExecutionTraceProps {
  steps: MessageStep[];
  isStreaming?: boolean;
  startedAt?: number | null;
  durationMs?: number | null;
  stageLabel?: string;
  defaultOpen?: boolean;
}

function getActionLabel(step: MessageStep): string {
  if (step.type === 'compaction') return '整理记忆';
  if (step.type === 'thinking') return '思考';
  if (step.type === 'plan') return '规划方案';
  if (step.toolName === 'runCommand') return '运行检查';
  if (step.label) {
    if (step.label === '执行命令') return '运行检查';
    if (step.label === '架构规划') return '规划方案';
    if (step.label === '上下文压缩') return '整理记忆';
    return step.label;
  }
  switch (step.toolName) {
    case 'listFiles':
      return '查看目录';
    case 'readFile':
      return '查看文件';
    case 'writeFile':
      return '生成文件';
    case 'replaceInFile':
      return '修改文件';
    case 'deleteFile':
      return '删除文件';
    case 'searchImages':
      return '查找配图';
    default:
      return step.toolName || '执行步骤';
  }
}

function StepTypeIcon({ step }: { step: MessageStep }) {
  const iconClass = 'w-3.5 h-3.5 shrink-0';
  const style = {
    color:
      step.status === 'error'
        ? 'var(--status-danger)'
        : step.status === 'running'
          ? 'var(--focus-ring)'
          : 'var(--text-muted)',
  };

  if (step.status === 'running') {
    return <Loader2 className={`${iconClass} animate-spin`} style={style} />;
  }
  if (step.type === 'compaction') return <Minimize2 className={iconClass} style={style} />;
  if (step.type === 'thinking') return <Brain className={iconClass} style={style} />;
  if (step.type === 'plan') return <Compass className={iconClass} style={style} />;
  switch (step.toolName) {
    case 'listFiles':
      return <FolderTree className={iconClass} style={style} />;
    case 'readFile':
      return <FileText className={iconClass} style={style} />;
    case 'writeFile':
      return <FileCode2 className={iconClass} style={style} />;
    case 'replaceInFile':
      return <FileDiff className={iconClass} style={style} />;
    case 'deleteFile':
      return <FileX2 className={iconClass} style={style} />;
    case 'searchImages':
      return <ImageIcon className={iconClass} style={style} />;
    case 'runCommand':
      return <Terminal className={iconClass} style={style} />;
    default:
      return <Terminal className={iconClass} style={style} />;
  }
}

function cleanInlineMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[\s\S]*$/g, ' ')
    .replace(/[#*`>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCleanPreview(text: string): string {
  return cleanInlineMarkdown(text);
}

/**
 * Extracts the latest meaningful line / sentence so streaming thinking rows
 * continuously reflect real-time progress instead of staying stuck on line 1.
 */
function extractLatestLinePreview(text: string): string {
  const withoutCode = text.replace(/```[\s\S]*?```/g, '\n').replace(/```[\s\S]*$/g, '\n');
  const lines = withoutCode
    .split(/\r?\n/)
    .map((line) => cleanInlineMarkdown(line))
    .filter((line) => line.length > 0);

  if (lines.length === 0) return '';

  let latest = lines[lines.length - 1]!;
  // If the brand-new trailing line only has a few tokens so far, merge with previous line to avoid jitter
  if (latest.length < 12 && lines.length >= 2) {
    latest = `${lines[lines.length - 2]} ${latest}`.trim();
  }

  // If the latest paragraph is a long wall of text without newlines, pick its latest sentence(s)
  if (latest.length > 120) {
    const sentences = latest
      .split(/(?<=[。！？.!?；;])\s*/u)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (sentences.length >= 2) {
      let tail = sentences[sentences.length - 1]!;
      if (tail.length < 24) {
        tail = `${sentences[sentences.length - 2]} ${tail}`.trim();
      }
      latest = tail;
    }
  }

  return latest;
}

function buildStepPreviewText(step: MessageStep): string {
  if (step.type === 'compaction') {
    return step.summary || extractCleanPreview(step.content || '') || '已归档早期对话上下文';
  }
  if (step.type === 'thinking') {
    const latest = extractLatestLinePreview(step.content || '');
    return latest || '正在整理思路...';
  }
  if (step.type === 'plan') {
    const clean =
      step.status === 'running'
        ? extractLatestLinePreview(step.content || '')
        : extractCleanPreview(step.content || '');
    return clean || '正在梳理页面结构与功能方案...';
  }
  const target = step.filePath || step.argsSummary || '';
  if (step.toolName === 'writeFile' && step.summary) {
    return `${target} (${step.summary})`;
  }
  if (step.toolName === 'replaceInFile' && step.summary) {
    return `${target} (${step.summary})`;
  }
  if (step.toolName === 'searchImages') {
    const q = step.detail?.query ? `"${step.detail.query}"` : step.argsSummary || '';
    if (step.summary) return q ? `${q} (${step.summary})` : step.summary;
    return q || '正在搜索实拍图...';
  }
  if (step.toolName === 'runCommand') {
    const cmd = step.detail?.command || step.argsSummary || '';
    if (/tsc\b.*--noEmit/.test(cmd)) {
      if (step.status === 'running') return '正在进行代码类型校验...';
      return step.status === 'error' ? '代码类型校验发现问题' : '代码类型校验通过';
    }
    if (/vite\s+build|npm\s+run\s+build/.test(cmd)) {
      if (step.status === 'running') return '正在进行应用构建检查...';
      return step.status === 'error' ? '应用构建检查发现问题' : '应用构建检查通过';
    }
    if (/^curl\b/.test(cmd.trim())) {
      if (step.status === 'running') return '正在检查后端接口响应...';
      return step.status === 'error' ? '后端接口检查未通过' : '后端接口检查通过';
    }
    if (step.summary) return cmd ? `$ ${cmd} (${step.summary})` : step.summary;
    return cmd ? `$ ${cmd}` : '正在运行环境自检...';
  }
  return target || step.summary || '';
}

function buildSecondarySummary(
  steps: MessageStep[],
  isStreaming: boolean,
  stageLabel?: string,
): string {
  const hasCompaction = steps.some((s) => s.type === 'compaction');
  const hasPlan = steps.some((s) => s.type === 'plan');
  const hasThinking = steps.some((s) => s.type === 'thinking');
  const toolSteps = steps.filter((s) => s.type === 'tool');
  const writtenFiles = new Set(
    toolSteps
      .filter((s) => (s.toolName === 'writeFile' || s.toolName === 'replaceInFile') && s.filePath)
      .map((s) => s.filePath!),
  );

  if (isStreaming && steps.length === 0) {
    return stageLabel || '正在理解需求并构思方案...';
  }

  const parts: string[] = [];
  if (hasCompaction) parts.push('整理了对话记忆');
  if (hasPlan) parts.push('构思了方案');
  else if (hasThinking) parts.push('构思了方案');
  if (toolSteps.length > 0) parts.push(`执行了 ${toolSteps.length} 步操作`);
  if (writtenFiles.size > 0) parts.push(`更新了 ${writtenFiles.size} 个文件`);

  if (parts.length === 0) {
    return isStreaming ? stageLabel || '正在制作中...' : '已完成制作';
  }

  return parts.join('，');
}

function hasExpandableDetail(step: MessageStep): boolean {
  if (step.type === 'thinking' || step.type === 'plan' || step.type === 'compaction') {
    return Boolean(step.content?.trim());
  }
  if (step.detail) {
    return Boolean(
      (step.detail.kind === 'images' && step.detail.images && step.detail.images.length > 0) ||
        step.detail.kind === 'command' ||
        step.detail.command ||
        step.detail.contentPreview ||
        step.detail.oldText ||
        step.detail.newText ||
        step.detail.readPreview ||
        (step.detail.files && step.detail.files.length > 0) ||
        step.detail.errorMessage,
    );
  }
  return Boolean(step.summary || step.filePath);
}

const SOURCE_LABELS: Record<'unsplash' | 'pexels' | 'wikimedia', string> = {
  unsplash: 'Unsplash',
  pexels: 'Pexels',
  wikimedia: 'Wikimedia',
};

function ImageSearchResultGrid({ images }: { images: ImageSearchResult[] }) {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  async function handleCopyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      data-testid="search-images-grid"
      className="p-2.5 grid grid-cols-2 gap-2 max-h-72 overflow-y-auto trace-scroll min-w-0 max-w-full"
    >
      {images.map((img, idx) => {
        const isCopied = copiedUrl === img.url;
        return (
          <div
            key={`${img.url}-${idx}`}
            data-testid="search-images-card"
            title={img.alt}
            className="group relative rounded-lg overflow-hidden border min-w-0"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface)',
            }}
          >
            <div className="aspect-[4/3] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800 relative">
              <img
                src={img.thumbUrl || img.url}
                alt={img.alt}
                loading="lazy"
                className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
              />
              {/* Top-left size & source pill */}
              <div className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-md bg-zinc-950/70 backdrop-blur-[2px] px-1.5 py-0.5 text-[9.5px] font-mono text-zinc-100">
                <span>{SOURCE_LABELS[img.source]}</span>
                {img.width > 0 && img.height > 0 && (
                  <span className="opacity-75">
                    {img.width}×{img.height}
                  </span>
                )}
              </div>

              {/* Hover overlay with alt + copy URL */}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-2 pt-5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-end justify-between gap-1.5">
                <p className="text-[10.5px] leading-snug text-white line-clamp-2 min-w-0 flex-1">
                  {img.alt}
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl(img.url)}
                  title={isCopied ? '已复制图片链接' : '复制图片 URL'}
                  className="shrink-0 w-6 h-6 rounded-md bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer backdrop-blur-xs"
                >
                  {isCopied ? (
                    <Check className="w-3 h-3 text-emerald-300" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StepDetailDrawer({ step }: { step: MessageStep }) {
  const drawerScrollRef = useRef<HTMLDivElement>(null);
  const drawerAutoFollowRef = useRef(true);
  const contentLength = step.content?.length ?? 0;

  useEffect(() => {
    if (step.status !== 'running' || !drawerAutoFollowRef.current) return;
    if (contentLength < 0) return;
    const el = drawerScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [step.status, contentLength]);

  if (step.type === 'thinking' || step.type === 'plan' || step.type === 'compaction') {
    return (
      <div
        className="ml-3 mt-1 mb-2 pl-3 border-l min-w-0 max-w-full"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          ref={drawerScrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            drawerAutoFollowRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 28;
          }}
          className="rounded-lg px-3 py-2.5 max-h-64 overflow-y-auto trace-scroll min-w-0 max-w-full"
          style={{
            backgroundColor: 'var(--bg-code)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <MarkdownText content={step.content || ''} compact />
        </div>
      </div>
    );
  }

  const detail = step.detail;
  const isError = step.status === 'error';

  return (
    <div
      className="ml-3 mt-1 mb-2 pl-3 border-l min-w-0 max-w-full"
      style={{ borderColor: isError ? 'var(--status-danger-border)' : 'var(--border-subtle)' }}
    >
      <div
        className="rounded-lg overflow-hidden min-w-0 max-w-full text-[12px]"
        style={{
          backgroundColor: 'var(--bg-code)',
          border: `1px solid ${isError ? 'var(--status-danger-border)' : 'var(--border-subtle)'}`,
        }}
      >
        {/* Header bar */}
        <div
          className="px-3 py-1.5 flex items-center justify-between gap-2 border-b text-[11px]"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <span className="font-mono truncate min-w-0" style={{ color: 'var(--text-primary)' }}>
            {step.filePath || step.argsSummary || step.toolName}
          </span>
          <span className="shrink-0 tabular-nums">
            {detail?.lineCount !== undefined
              ? `${detail.isNew ? '新建 · ' : ''}${detail.lineCount} 行`
              : step.summary || ''}
          </span>
        </div>

        {/* Error callout */}
        {isError && (detail?.errorMessage || step.summary) && (
          <div
            className="px-3 py-2 text-[11.5px] font-mono break-all [overflow-wrap:anywhere]"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              color: 'var(--status-danger)',
            }}
          >
            {detail?.errorMessage || step.summary}
          </div>
        )}

        {/* writeFile preview */}
        {step.toolName === 'writeFile' && detail?.contentPreview && (
          <pre
            className="p-3 m-0 max-h-56 overflow-auto trace-scroll font-mono text-[11.5px] leading-[1.55] max-w-full"
            style={{ color: 'var(--text-primary)' }}
          >
            <code>{detail.contentPreview}</code>
          </pre>
        )}

        {/* replaceInFile diff */}
        {step.toolName === 'replaceInFile' && (detail?.oldText || detail?.newText) && (
          <div className="max-h-60 overflow-auto trace-scroll font-mono text-[11.5px] leading-[1.6] max-w-full">
            {detail.oldText && (
              <pre
                className="m-0 px-3 py-2 border-b whitespace-pre overflow-x-auto"
                style={{
                  backgroundColor: 'var(--diff-del-bg)',
                  color: 'var(--diff-del-text)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {detail.oldText
                  .split('\n')
                  .map((line) => `- ${line}`)
                  .join('\n')}
              </pre>
            )}
            {detail.newText && (
              <pre
                className="m-0 px-3 py-2 whitespace-pre overflow-x-auto"
                style={{
                  backgroundColor: 'var(--diff-add-bg)',
                  color: 'var(--diff-add-text)',
                }}
              >
                {detail.newText
                  .split('\n')
                  .map((line) => `+ ${line}`)
                  .join('\n')}
              </pre>
            )}
          </div>
        )}

        {/* readFile preview */}
        {step.toolName === 'readFile' && detail?.readPreview && (
          <pre
            className="p-3 m-0 max-h-48 overflow-auto trace-scroll font-mono text-[11.5px] leading-[1.55] max-w-full"
            style={{ color: 'var(--text-secondary)' }}
          >
            <code>{detail.readPreview}</code>
          </pre>
        )}

        {/* listFiles entries */}
        {step.toolName === 'listFiles' && detail?.files && detail.files.length > 0 && (
          <div
            className="px-3 py-2 max-h-44 overflow-y-auto trace-scroll font-mono text-[11.5px] space-y-0.5"
            style={{ color: 'var(--text-secondary)' }}
          >
            {detail.files.map((f, i) => (
              <div key={i} className="truncate">
                {f}
              </div>
            ))}
          </div>
        )}

        {/* searchImages gallery */}
        {step.toolName === 'searchImages' && detail?.images && detail.images.length > 0 && (
          <ImageSearchResultGrid images={detail.images} />
        )}

        {/* runCommand container terminal output */}
        {step.toolName === 'runCommand' && (
          <div
            data-testid="run-command-drawer"
            className="font-mono text-[11.5px] leading-[1.6]"
            style={{ backgroundColor: '#0d0e12', color: '#e4e4e7' }}
          >
            <div
              className="px-3 py-1.5 flex items-center justify-between gap-2 border-b text-[11px]"
              style={{ borderColor: 'rgba(255,255,255,0.08)' }}
            >
              <span className="truncate text-emerald-300">
                $ {detail?.command || step.argsSummary}
              </span>
              {detail?.exitCode !== undefined && (
                <span
                  className="shrink-0 rounded px-1.5 py-px text-[10px] font-semibold"
                  style={{
                    backgroundColor:
                      detail.exitCode === 0 ? 'rgba(16,185,129,0.18)' : 'rgba(239,68,68,0.2)',
                    color: detail.exitCode === 0 ? '#6ee7b7' : '#fca5a5',
                  }}
                >
                  exit {detail.exitCode}
                </span>
              )}
            </div>
            <pre className="p-3 m-0 max-h-56 overflow-auto trace-scroll whitespace-pre-wrap break-all text-zinc-300">
              {detail?.output?.trim()
                ? detail.output
                : detail?.exitCode === 0
                  ? '✓ 编译检查通过，无输出错误 (exit 0)'
                  : step.status === 'running'
                    ? '正在容器内执行...'
                    : detail?.errorMessage || '(无输出)'}
            </pre>
            {detail?.truncated && (
              <div className="px-3 py-1 text-[10px] text-zinc-500 border-t border-white/5">
                输出已按 4KB 安全上限截断
              </div>
            )}
          </div>
        )}

        {/* deleteFile or minimal fallback */}
        {step.toolName === 'deleteFile' && !isError && (
          <div className="px-3 py-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
            已从工作区移除 <span className="font-mono">{step.filePath}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ExecutionTrace({
  steps,
  isStreaming = false,
  startedAt,
  durationMs,
  stageLabel,
  defaultOpen = false,
}: ExecutionTraceProps) {
  const [traceOpen, setTraceOpen] = useState(defaultOpen || isStreaming);
  const [listOpen, setListOpen] = useState(true);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const [liveSeconds, setLiveSeconds] = useState(0);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const autoFollowRef = useRef(true);

  const lastStep = steps[steps.length - 1];
  const scrollSignal = `${steps.length}:${lastStep?.id ?? ''}:${lastStep?.status ?? ''}:${lastStep?.content?.length ?? 0}:${lastStep?.summary ?? ''}`;

  useEffect(() => {
    if (isStreaming) {
      setTraceOpen(true);
      autoFollowRef.current = true;
    }
  }, [isStreaming]);

  useEffect(() => {
    if (!isStreaming || !traceOpen || !listOpen || !autoFollowRef.current) return;
    if (!scrollSignal) return;
    const el = listScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isStreaming, traceOpen, listOpen, scrollSignal]);

  useEffect(() => {
    if (!isStreaming || !startedAt) return;
    const update = () => {
      setLiveSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isStreaming, startedAt]);

  if (!isStreaming && steps.length === 0) return null;

  function toggleStep(id: string) {
    setExpandedStepIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const topTitle = isStreaming
    ? `思考与制作中，已用时 ${formatLiveElapsed(liveSeconds)}`
    : durationMs
      ? `已完成，用时 ${formatDuration(durationMs)}`
      : '已完成';

  const secondarySummary = buildSecondarySummary(steps, isStreaming, stageLabel);

  return (
    <div className="min-w-0 max-w-full" data-testid="execution-trace">
      {/* Top-level frameless collapsible header (Screenshot 2 style) */}
      <button
        onClick={() => setTraceOpen((v) => !v)}
        data-testid="trace-toggle"
        className="group inline-flex items-center gap-1.5 py-1 text-[13px] transition-colors cursor-pointer select-none"
        style={{ color: isStreaming ? 'var(--text-primary)' : 'var(--text-secondary)' }}
      >
        {isStreaming && (
          <span
            className="w-1.5 h-1.5 rounded-full animate-pulse shrink-0"
            style={{ backgroundColor: 'var(--focus-ring)' }}
          />
        )}
        <span className="tabular-nums font-normal">{topTitle}</span>
        {traceOpen ? (
          <ChevronUp
            className="w-3.5 h-3.5 transition-transform"
            style={{ color: 'var(--text-muted)' }}
          />
        ) : (
          <ChevronDown
            className="w-3.5 h-3.5 transition-transform"
            style={{ color: 'var(--text-muted)' }}
          />
        )}
      </button>

      {traceOpen && (
        <div
          className="mt-1.5 pt-2.5 pb-1 border-t min-w-0 max-w-full"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Secondary summary header */}
          <button
            onClick={() => setListOpen((v) => !v)}
            className="w-full flex items-center gap-1.5 py-1 text-left text-[12.5px] transition-colors cursor-pointer select-none min-w-0"
            style={{ color: 'var(--text-secondary)' }}
          >
            {listOpen ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            ) : (
              <ChevronDown
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--text-muted)' }}
              />
            )}
            <span className="truncate">{secondarySummary}</span>
          </button>

          {/* Vertical scrollable trace entries */}
          {listOpen && steps.length > 0 && (
            <div
              ref={listScrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                autoFollowRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 28;
              }}
              className="mt-1 max-h-[290px] overflow-y-auto trace-scroll pr-1 space-y-0.5 min-w-0 max-w-full"
            >
              {steps.map((step) => {
                const isExpanded = Boolean(expandedStepIds[step.id]);
                const expandable = hasExpandableDetail(step);
                const durationLabel = formatStepDuration(step.durationMs);
                const previewText = buildStepPreviewText(step);
                const actionLabel = getActionLabel(step);

                return (
                  <div key={step.id} className="min-w-0 max-w-full">
                    <button
                      onClick={() => expandable && toggleStep(step.id)}
                      data-testid={`trace-step-${step.type}`}
                      className={`w-full flex items-center gap-2 py-1.5 px-1.5 rounded-lg text-left transition-colors min-w-0 max-w-full ${
                        expandable ? 'hover:bg-[var(--bg-hover)] cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <StepTypeIcon step={step} />

                      <span
                        className="text-[12.5px] font-medium shrink-0"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {actionLabel}
                      </span>

                      {previewText && (
                        <>
                          <span
                            className="text-[12px] shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            ·
                          </span>
                          <span
                            className={`text-[12.5px] truncate flex-1 min-w-0 ${
                              step.type === 'tool' ? 'font-mono text-[12px]' : ''
                            }`}
                            style={{
                              color:
                                step.status === 'running'
                                  ? 'var(--text-secondary)'
                                  : 'var(--text-muted)',
                            }}
                          >
                            {previewText}
                          </span>
                        </>
                      )}

                      <div className="flex items-center gap-1.5 shrink-0 ml-auto pl-2">
                        {durationLabel && (
                          <span
                            className="text-[11px] font-mono tabular-nums"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {durationLabel}
                          </span>
                        )}
                        {step.status === 'success' && (
                          <Check
                            className="w-3 h-3 shrink-0"
                            style={{ color: 'var(--status-success)' }}
                          />
                        )}
                        {step.status === 'error' && (
                          <XCircle
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--status-danger)' }}
                          />
                        )}
                        {expandable &&
                          (isExpanded ? (
                            <ChevronDown
                              className="w-3 h-3 shrink-0"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          ) : (
                            <ChevronRight
                              className="w-3 h-3 shrink-0 opacity-60"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          ))}
                      </div>
                    </button>

                    {isExpanded && expandable && <StepDetailDrawer step={step} />}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
