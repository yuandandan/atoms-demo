import { type MessageStep, STARTER_PROMPTS } from '@atoms-demo/shared';
import {
  AlertCircle,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Crosshair,
  FileCode2,
  GitBranch,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Square,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useWorkspaceStore } from '../../stores/workspace';
import type { VersionSummary } from '../layout/TopToolbar';
import { MarkdownText } from './MarkdownText';

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  agentRole: 'planner' | 'engineer' | null;
  content: string;
  steps: MessageStep[];
  versionNumber: number | null;
  createdAt: string;
}

interface ChatPanelProps {
  projectId: string;
  isExample: boolean;
  messages: ChatMessageItem[];
  versions: VersionSummary[];
  currentVersion: number;
  onSendMessage: (text: string) => void;
  onStopStreaming: () => void;
  onRetryLast: () => void;
  onPreviewVersion: (versionNumber: number) => void;
  onRollbackVersion: (versionNumber: number) => void;
}

function PlannerCard({
  content,
  isStreaming = false,
}: {
  content: string;
  isStreaming?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--shadow-xs)',
      }}
    >
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Compass className="w-3.5 h-3.5" style={{ color: 'var(--focus-ring)' }} />
          <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Planner · 架构与数据规划
          </span>
          {isStreaming && (
            <Loader2 className="w-3 h-3 animate-spin" style={{ color: 'var(--focus-ring)' }} />
          )}
        </div>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
        )}
      </button>
      {expanded && (
        <div className="px-3.5 py-3">
          <MarkdownText content={content} />
        </div>
      )}
    </div>
  );
}

function ToolStepsCard({
  steps,
  defaultExpanded = false,
}: {
  steps: MessageStep[];
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (steps.length === 0) return null;

  const runningCount = steps.filter((s) => s.status === 'running').length;
  const errorCount = steps.filter((s) => s.status === 'error').length;

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      >
        <div className="flex items-center gap-2">
          {runningCount > 0 ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--focus-ring)' }} />
          ) : (
            <Terminal className="w-3.5 h-3.5" style={{ color: 'var(--text-secondary)' }} />
          )}
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
            {runningCount > 0
              ? `Engineer 正在执行操作 (${steps.length} 步)...`
              : `Engineer 执行记录 · ${steps.length} 步`}
          </span>
          {errorCount > 0 && (
            <span
              className="rounded px-1.5 py-px text-[10px] font-medium"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger)',
              }}
            >
              {errorCount} 异常
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
        ) : (
          <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
        )}
      </button>

      {expanded && (
        <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {steps.map((step) => (
            <div
              key={step.id}
              className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]"
            >
              <div className="flex items-center gap-2 min-w-0">
                {step.status === 'running' ? (
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin shrink-0"
                    style={{ color: 'var(--focus-ring)' }}
                  />
                ) : step.status === 'success' ? (
                  <CheckCircle2
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--status-success)' }}
                  />
                ) : (
                  <XCircle
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--status-danger)' }}
                  />
                )}

                <span
                  className="font-mono text-[11px] font-medium shrink-0"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {step.toolName}
                </span>

                {(step.filePath || step.argsSummary) && (
                  <span
                    className="font-mono text-[11px] truncate px-1.5 py-0.5 rounded"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {step.filePath || step.argsSummary}
                  </span>
                )}
              </div>

              {step.summary && (
                <span
                  className="text-[11px] shrink-0 tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {step.summary}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function VersionMilestoneCard({
  versionNumber,
  versionInfo,
  isCurrent,
  onPreview,
  onRollback,
}: {
  versionNumber: number;
  versionInfo?: VersionSummary;
  isCurrent: boolean;
  onPreview: () => void;
  onRollback: () => void;
}) {
  return (
    <div
      className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--shadow-xs)',
      }}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <GitBranch className="w-3.5 h-3.5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className="font-mono text-[11px] font-semibold px-1.5 py-px rounded tabular-nums"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              v{versionNumber}
            </span>
            <span
              className="text-[12.5px] font-medium truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {versionInfo?.title || `应用快照 v${versionNumber}`}
            </span>
          </div>
          <div
            className="text-[11px] mt-0.5 flex items-center gap-2"
            style={{ color: 'var(--text-muted)' }}
          >
            <span className="inline-flex items-center gap-1 tabular-nums">
              <FileCode2 className="w-3 h-3" />
              {versionInfo?.changedFiles.length ?? 0} 个文件变更
            </span>
            {isCurrent && <span style={{ color: 'var(--status-success)' }}>· 当前工作区版本</span>}
          </div>
        </div>
      </div>

      {!isCurrent && (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={onPreview}
            className="h-7 px-2.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            预览
          </button>
          <button
            onClick={onRollback}
            className="h-7 px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-opacity hover:opacity-90 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-bg)',
              color: 'var(--accent-fg)',
            }}
          >
            <RotateCcw className="w-3 h-3" />
            回滚
          </button>
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  isExample,
  messages,
  versions,
  currentVersion,
  onSendMessage,
  onStopStreaming,
  onRetryLast,
  onPreviewVersion,
  onRollbackVersion,
}: ChatPanelProps) {
  const { streaming, selectedElement, setSelectedElement } = useWorkspaceStore();
  const [input, setInput] = useState('');
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const autoScrollKey = `${messages.length}:${streaming.plannerText.length}:${streaming.engineerText.length}:${streaming.steps.length}`;
  useEffect(() => {
    if (!autoScrollKey) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [autoScrollKey]);

  const inputLen = input.length;
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || inputLen < 0) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [inputLen]);

  function handleSubmit() {
    const trimmed = input.trim();
    if (!trimmed || streaming.active) return;
    setInput('');
    onSendMessage(trimmed);
  }

  const versionMap = new Map(versions.map((v) => [v.versionNumber, v]));
  const isEmptyProject = messages.length === 0 && !streaming.active;

  return (
    <section
      className="h-full flex flex-col min-w-0"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Message Timeline or Empty Welcome */}
      <div className="flex-1 overflow-y-auto px-4 py-5">
        {isEmptyProject ? (
          <div className="max-w-lg mx-auto py-4 space-y-6">
            <div className="space-y-2">
              <div
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Layers className="w-3 h-3" style={{ color: 'var(--focus-ring)' }} />
                <span>Planner → Engineer · Full-Stack Builder</span>
              </div>
              <h1
                className="text-[20px] font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                用自然语言构建可持久化的全栈应用
              </h1>
              <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                输入你的产品想法，或直接点击下方模板一键体验多文件生成、实时预览与 Atoms Cloud
                数据持久化。
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {STARTER_PROMPTS.map((card) => (
                <button
                  key={card.id}
                  onClick={() => onSendMessage(card.prompt)}
                  className="group text-left rounded-xl border p-3.5 transition-all cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    boxShadow: 'var(--shadow-xs)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[10.5px] font-mono font-medium uppercase tracking-wide"
                      style={{ color: 'var(--focus-ring)' }}
                    >
                      {card.category}
                    </span>
                    <ArrowUp
                      className="w-3.5 h-3.5 rotate-45 opacity-0 group-hover:opacity-100 transition-opacity"
                      style={{ color: 'var(--text-muted)' }}
                    />
                  </div>
                  <div
                    className="mt-1 text-[13.5px] font-semibold tracking-tight"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {card.title}
                  </div>
                  <p
                    className="mt-1 text-[12px] leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {card.subtitle}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 max-w-2xl mx-auto">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div
                      className="max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-[13px] leading-relaxed border"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {msg.content}
                    </div>
                  </div>
                );
              }

              if (msg.agentRole === 'planner') {
                return <PlannerCard key={msg.id} content={msg.content} />;
              }

              return (
                <div key={msg.id} className="space-y-2.5">
                  {msg.steps.length > 0 && <ToolStepsCard steps={msg.steps} />}
                  <div
                    className="rounded-xl border px-3.5 py-3"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <MarkdownText content={msg.content} />
                  </div>
                  {msg.versionNumber && (
                    <VersionMilestoneCard
                      versionNumber={msg.versionNumber}
                      versionInfo={versionMap.get(msg.versionNumber)}
                      isCurrent={msg.versionNumber === currentVersion}
                      onPreview={() => onPreviewVersion(msg.versionNumber!)}
                      onRollback={() => onRollbackVersion(msg.versionNumber!)}
                    />
                  )}
                </div>
              );
            })}

            {/* Active Streaming Turn */}
            {streaming.active && (
              <div className="space-y-3">
                {streaming.lastUserPrompt && (
                  <div className="flex justify-end">
                    <div
                      className="max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-[13px] leading-relaxed border"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {streaming.lastUserPrompt}
                    </div>
                  </div>
                )}

                <div
                  className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin"
                    style={{ color: 'var(--focus-ring)' }}
                  />
                  <span>{streaming.stageLabel || '正在处理...'}</span>
                </div>

                {streaming.plannerText && (
                  <PlannerCard
                    content={streaming.plannerText}
                    isStreaming={streaming.stage === 'planner'}
                  />
                )}

                {streaming.steps.length > 0 && (
                  <ToolStepsCard steps={streaming.steps} defaultExpanded={true} />
                )}

                {streaming.engineerText && (
                  <div
                    className="rounded-xl border px-3.5 py-3"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <MarkdownText content={streaming.engineerText} />
                  </div>
                )}
              </div>
            )}

            {/* Stream Error + Retry */}
            {streaming.error && !streaming.active && (
              <div
                className="rounded-xl border p-3.5 flex items-start justify-between gap-3"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  borderColor: 'var(--status-danger-border)',
                }}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle
                    className="w-4 h-4 shrink-0 mt-0.5"
                    style={{ color: 'var(--status-danger)' }}
                  />
                  <div className="text-[12.5px]" style={{ color: 'var(--status-danger)' }}>
                    <div className="font-semibold">生成中断</div>
                    <div className="mt-0.5 break-all opacity-90">{streaming.error}</div>
                  </div>
                </div>
                <button
                  onClick={onRetryLast}
                  className="h-7 px-2.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <RefreshCw className="w-3 h-3" />
                  重试
                </button>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Composer Card */}
      <div
        className="shrink-0 p-3 border-t"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {isExample && (
          <div
            className="mb-2 px-3 py-1.5 rounded-lg border text-[11.5px] flex items-center justify-between"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>当前为预置示例项目 · 发消息或编辑代码将自动静默 Fork 到你的个人工作区</span>
          </div>
        )}

        <div
          className="rounded-xl border transition-colors"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-xs)',
          }}
        >
          {/* Selected Element Pill */}
          {selectedElement && (
            <div
              className="px-3 pt-2.5 flex items-center gap-2"
              data-testid="selected-element-pill"
            >
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium border max-w-full"
                style={{
                  backgroundColor: 'var(--focus-soft)',
                  borderColor: 'var(--focus-ring)',
                  color: 'var(--focus-ring)',
                }}
              >
                <Crosshair className="w-3 h-3 shrink-0" />
                <span className="font-mono">&lt;{selectedElement.tagName}&gt;</span>
                {selectedElement.text && (
                  <span className="truncate max-w-[200px]">"{selectedElement.text}"</span>
                )}
                <button
                  onClick={() => setSelectedElement(null)}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 cursor-pointer"
                  title="移除选中元素上下文"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={2}
            disabled={streaming.active}
            data-testid="chat-input"
            placeholder={
              selectedElement
                ? `描述你想如何调整选中的 <${selectedElement.tagName}> 元素...`
                : '描述你想构建的功能或修改意见，例如：给预约列表增加导出 CSV 按钮...'
            }
            className="w-full resize-none bg-transparent px-3.5 py-2.5 text-[13.5px] leading-relaxed focus:outline-none"
            style={{ color: 'var(--text-primary)' }}
          />

          <div className="px-3 pb-2.5 flex items-center justify-between gap-2">
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <kbd
                className="font-mono px-1 py-0.5 rounded border text-[10px]"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                ⌘↵
              </kbd>{' '}
              发送
            </span>

            {streaming.active ? (
              <button
                onClick={onStopStreaming}
                data-testid="stop-btn"
                className="h-7 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-medium transition-opacity hover:opacity-90 cursor-pointer"
                style={{
                  backgroundColor: 'var(--status-danger)',
                  color: '#ffffff',
                }}
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                onClick={handleSubmit}
                disabled={!input.trim()}
                data-testid="send-btn"
                className="h-7 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-medium transition-opacity disabled:opacity-40 cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-bg)',
                  color: 'var(--accent-fg)',
                }}
              >
                <ArrowUp className="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
