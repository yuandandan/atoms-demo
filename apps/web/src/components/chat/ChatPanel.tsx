import {
  type ChatAttachment,
  type ContextUsageInfo,
  DEFAULT_IMAGE_ONLY_PROMPT,
  type MessageStep,
  type ReasoningEffort,
  STARTER_PROMPTS,
  UPLOAD_LIMITS,
} from '@atoms-demo/shared';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  FileCode2,
  GitBranch,
  Layers,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatFileSize, uploadImageFile, validateImageFile } from '../../lib/uploads';
import { useWorkspaceStore } from '../../stores/workspace';
import type { VersionSummary } from '../layout/TopToolbar';
import { ExecutionTrace } from './ExecutionTrace';
import { FloatingComposer, type PendingUploadItem } from './FloatingComposer';
import { MarkdownText } from './MarkdownText';
import {
  formatDuration,
  formatFullTimestamp,
  formatMessageTime,
  formatReasoningEffortLabel,
  formatTokenCount,
} from './format-time';

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  agentRole: 'planner' | 'engineer' | null;
  content: string;
  steps: MessageStep[];
  attachments?: ChatAttachment[];
  versionNumber: number | null;
  durationMs: number | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningEffort: ReasoningEffort | null;
  createdAt: string;
}

interface LightboxImage {
  url: string;
  name: string;
  size?: number;
}

interface ChatPanelProps {
  projectId: string;
  isExample: boolean;
  messages: ChatMessageItem[];
  versions: VersionSummary[];
  currentVersion: number;
  contextUsage: ContextUsageInfo | null;
  isCompacting: boolean;
  onCompactContext: () => void;
  onSendMessage: (text: string, attachments?: ChatAttachment[]) => void;
  onStopStreaming: () => void;
  onRetryLast: () => void;
  onPreviewVersion: (versionNumber: number) => void;
  onRollbackVersion: (versionNumber: number) => void;
}

function CopyButton({ text, title = '复制内容' }: { text: string; title?: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={copied ? '已复制' : title}
      className="p-1 rounded-md transition-colors hover:bg-[var(--bg-hover)] cursor-pointer inline-flex items-center justify-center"
      style={{ color: copied ? 'var(--status-success)' : 'var(--text-muted)' }}
    >
      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

function AttachmentThumbGrid({
  attachments,
  onPreview,
}: {
  attachments: ChatAttachment[];
  onPreview: (img: LightboxImage) => void;
}) {
  if (attachments.length === 0) return null;

  const isSingle = attachments.length === 1;

  return (
    <div
      data-testid="user-message-attachments"
      className={`mb-2 grid gap-1.5 ${isSingle ? 'grid-cols-1' : 'grid-cols-2'}`}
    >
      {attachments.map((att) => (
        <button
          key={att.id}
          type="button"
          data-testid="user-attachment-thumb"
          onClick={() => onPreview(att)}
          title={`点击查看大图 · ${att.name}`}
          className={`group relative overflow-hidden rounded-xl border text-left cursor-zoom-in focus:outline-none focus-visible:ring-2 ${
            isSingle ? 'max-w-[240px] max-h-[180px]' : 'w-[116px] h-[92px]'
          }`}
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
          }}
        >
          <img
            src={att.url}
            alt={att.name}
            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent px-2 py-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <div className="truncate text-[10px] font-medium text-white">{att.name}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

function ImageLightbox({ image, onClose }: { image: LightboxImage; onClose: () => void }) {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      data-testid="image-lightbox"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-6 animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-w-[88vw] max-h-[86vh] flex flex-col items-center gap-3"
      >
        <button
          type="button"
          data-testid="lightbox-close-btn"
          onClick={onClose}
          title="关闭预览 (ESC)"
          className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full bg-zinc-900/90 text-white border border-white/15 flex items-center justify-center hover:bg-zinc-800 cursor-pointer shadow-lg"
        >
          <X className="w-4 h-4" />
        </button>

        <img
          src={image.url}
          alt={image.name}
          data-testid="lightbox-image"
          className="max-w-[84vw] max-h-[78vh] rounded-2xl object-contain shadow-2xl bg-zinc-950/60"
        />

        <div className="inline-flex items-center gap-2 rounded-full bg-zinc-900/85 border border-white/10 px-3.5 py-1 text-[12px] text-zinc-200 max-w-full">
          <span className="truncate max-w-[320px]">{image.name}</span>
          {image.size !== undefined && (
            <>
              <span className="text-zinc-500">·</span>
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                {formatFileSize(image.size)}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function VersionInlineCapsule({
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
      className="inline-flex flex-wrap items-center gap-2 rounded-full px-3 py-1 text-[11.5px] max-w-full min-w-0"
      style={{
        backgroundColor: 'var(--bg-subtle)',
        color: 'var(--text-secondary)',
      }}
    >
      <span
        className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums shrink-0"
        style={{ color: 'var(--text-primary)' }}
      >
        <GitBranch className="w-3 h-3" style={{ color: 'var(--focus-ring)' }} />v{versionNumber}
      </span>
      <span className="truncate max-w-[200px]">
        {versionInfo?.title || `快照 v${versionNumber}`}
      </span>
      <span
        className="inline-flex items-center gap-1 text-[11px] tabular-nums shrink-0"
        style={{ color: 'var(--text-muted)' }}
      >
        <FileCode2 className="w-3 h-3" />
        {versionInfo?.changedFiles.length ?? 0} 文件
      </span>

      {isCurrent ? (
        <span
          className="text-[11px] font-medium shrink-0"
          style={{ color: 'var(--status-success)' }}
        >
          · 当前版本
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 ml-1 shrink-0">
          <button
            type="button"
            onClick={onPreview}
            className="text-[11px] font-medium hover:underline cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            预览
          </button>
          <span style={{ color: 'var(--border-strong)' }}>·</span>
          <button
            type="button"
            onClick={onRollback}
            className="text-[11px] font-medium inline-flex items-center gap-0.5 hover:underline cursor-pointer"
            style={{ color: 'var(--focus-ring)' }}
          >
            <RotateCcw className="w-2.5 h-2.5" />
            回滚
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * Merges legacy separate `planner` messages into the immediately following `engineer`
 * message's trace steps so older DB records seamlessly render in the frameless trace layout.
 */
function normalizeMessagesForDisplay(messages: ChatMessageItem[]): ChatMessageItem[] {
  const result: ChatMessageItem[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === 'assistant' && msg.agentRole === 'planner') {
      const next = messages[i + 1];
      const planStep: MessageStep = {
        id: `legacy_plan_${msg.id}`,
        type: 'plan',
        agent: 'planner',
        label: '架构规划',
        content: msg.content,
        status: 'success',
      };
      if (next && next.role === 'assistant') {
        result.push({
          ...next,
          steps: [planStep, ...next.steps],
        });
        i += 1;
        continue;
      }
      result.push({
        ...msg,
        steps: [planStep],
        content: '',
      });
      continue;
    }
    result.push(msg);
  }
  return result;
}

export function ChatPanel({
  projectId,
  isExample,
  messages,
  versions,
  currentVersion,
  contextUsage,
  isCompacting,
  onCompactContext,
  onSendMessage,
  onStopStreaming,
  onRetryLast,
  onPreviewVersion,
  onRollbackVersion,
}: ChatPanelProps) {
  const {
    streaming,
    selectedElement,
    setSelectedElement,
    systemConfig,
    reasoningEffort,
    setReasoningEffort,
  } = useWorkspaceStore();
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [pendingUploads, setPendingUploads] = useState<PendingUploadItem[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const attachmentsCountRef = useRef(0);
  attachmentsCountRef.current = attachments.length + pendingUploads.length;

  // Clear pending composer attachments when switching projects
  const prevProjectIdRef = useRef(projectId);
  useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      setAttachments([]);
      setPendingUploads([]);
      setUploadError(null);
    }
  }, [projectId]);

  const displayMessages = useMemo(() => normalizeMessagesForDisplay(messages), [messages]);

  const lastAssistantId = useMemo(() => {
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      if (displayMessages[i]!.role === 'assistant') {
        return displayMessages[i]!.id;
      }
    }
    return null;
  }, [displayMessages]);

  const autoScrollKey = `${displayMessages.length}:${streaming.plannerText.length}:${streaming.engineerText.length}:${streaming.steps.length}`;
  useEffect(() => {
    if (!autoScrollKey) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [autoScrollKey]);

  async function handleAddImageFiles(files: File[]) {
    if (files.length === 0) return;
    setUploadError(null);

    const remainingSlots = UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE - attachmentsCountRef.current;
    if (remainingSlots <= 0) {
      setUploadError(`单条消息最多附带 ${UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE} 张图片`);
      return;
    }

    const accepted = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      setUploadError(
        `最多附带 ${UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE} 张图片，已选取前 ${remainingSlots} 张`,
      );
    }

    for (const file of accepted) {
      const validationError = validateImageFile(file);
      if (validationError) {
        setUploadError(validationError);
        continue;
      }

      const tempId = `pending_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const previewUrl = URL.createObjectURL(file);
      setPendingUploads((prev) => [
        ...prev,
        { tempId, name: file.name || 'image.png', previewUrl },
      ]);

      try {
        const uploaded = await uploadImageFile(projectId, file);
        setAttachments((prev) => {
          if (prev.length >= UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE) return prev;
          return [...prev, uploaded];
        });
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : '图片上传失败');
      } finally {
        setPendingUploads((prev) => prev.filter((item) => item.tempId !== tempId));
        URL.revokeObjectURL(previewUrl);
      }
    }
  }

  function handleRemoveAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setUploadError(null);
  }

  function handleSubmit() {
    if (streaming.active || pendingUploads.length > 0) return;
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;

    const finalText = trimmed || DEFAULT_IMAGE_ONLY_PROMPT;
    const toSendAttachments = attachments.length > 0 ? [...attachments] : undefined;

    setInput('');
    setAttachments([]);
    setUploadError(null);
    onSendMessage(finalText, toSendAttachments);
  }

  const versionMap = new Map(versions.map((v) => [v.versionNumber, v]));
  const isEmptyProject = displayMessages.length === 0 && !streaming.active;

  return (
    <section
      data-testid="chat-panel"
      className="h-full flex flex-col min-w-0 max-w-full overflow-x-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Message Timeline or Empty Welcome */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 max-w-full px-5 pt-5 pb-10">
        {isEmptyProject ? (
          <div className="max-w-lg mx-auto py-4 space-y-6 min-w-0">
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
                输入你的产品想法，或直接上传参考图 / 素材，体验多文件生成、实时配图与 Atoms Cloud
                数据持久化。
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              {STARTER_PROMPTS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onSendMessage(card.prompt)}
                  className="group text-left rounded-xl border p-3.5 transition-all cursor-pointer min-w-0"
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
                      className="w-3.5 h-3.5 rotate-45 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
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
          <div className="space-y-6 max-w-2xl mx-auto min-w-0 w-full">
            {displayMessages.map((msg) => {
              if (msg.role === 'user') {
                const msgAttachments = msg.attachments ?? [];
                return (
                  <div
                    key={msg.id}
                    data-testid="user-message"
                    className="flex flex-col items-end min-w-0 max-w-full"
                  >
                    <div
                      className="max-w-[88%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-[1.65] break-words [overflow-wrap:anywhere] whitespace-pre-wrap"
                      style={{
                        backgroundColor: 'var(--bg-user-bubble)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <AttachmentThumbGrid
                        attachments={msgAttachments}
                        onPreview={setLightboxImage}
                      />
                      {msg.content}
                    </div>
                    <div
                      className="mt-1.5 flex items-center gap-1.5 pr-1 text-[11.5px] tabular-nums"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <span title={formatFullTimestamp(msg.createdAt)}>
                        {formatMessageTime(msg.createdAt)}
                      </span>
                      <CopyButton text={msg.content} title="复制消息" />
                    </div>
                  </div>
                );
              }

              const isLatestAssistant = msg.id === lastAssistantId && !streaming.active;

              return (
                <div
                  key={msg.id}
                  data-testid="assistant-message"
                  className="space-y-3 min-w-0 max-w-full"
                >
                  {msg.steps.length > 0 && (
                    <ExecutionTrace
                      steps={msg.steps}
                      durationMs={msg.durationMs}
                      defaultOpen={isLatestAssistant}
                    />
                  )}

                  {msg.content && (
                    <div className="min-w-0 max-w-full">
                      <MarkdownText content={msg.content} />
                    </div>
                  )}

                  {msg.versionNumber && (
                    <div className="pt-0.5 min-w-0 max-w-full">
                      <VersionInlineCapsule
                        versionNumber={msg.versionNumber}
                        versionInfo={versionMap.get(msg.versionNumber)}
                        isCurrent={msg.versionNumber === currentVersion}
                        onPreview={() => onPreviewVersion(msg.versionNumber!)}
                        onRollback={() => onRollbackVersion(msg.versionNumber!)}
                      />
                    </div>
                  )}

                  {/* Restrained Assistant Metadata Footer */}
                  {(() => {
                    const pTokens = msg.promptTokens ?? 0;
                    const cTokens = msg.completionTokens ?? 0;
                    const totalTokens = pTokens + cTokens;
                    const tokenTooltip =
                      totalTokens > 0
                        ? `输入 ${pTokens.toLocaleString()} · 输出 ${cTokens.toLocaleString()} · 合计 ${totalTokens.toLocaleString()} tokens`
                        : undefined;
                    return (
                      <div
                        data-testid="assistant-meta-footer"
                        className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[11.5px] tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <span
                          className="whitespace-nowrap"
                          title={formatFullTimestamp(msg.createdAt)}
                        >
                          {formatMessageTime(msg.createdAt)}
                        </span>
                        {msg.durationMs !== null && msg.durationMs > 0 && (
                          <>
                            <span>·</span>
                            <span className="whitespace-nowrap">
                              用时 {formatDuration(msg.durationMs)}
                            </span>
                          </>
                        )}
                        {totalTokens > 0 && (
                          <>
                            <span>·</span>
                            <span
                              data-testid="message-token-usage"
                              title={tokenTooltip}
                              className="font-mono text-[11px] whitespace-nowrap cursor-default transition-colors hover:text-[var(--text-secondary)]"
                            >
                              {formatTokenCount(totalTokens)} tokens
                            </span>
                          </>
                        )}
                        {msg.reasoningEffort && (
                          <span
                            data-testid="message-reasoning-badge"
                            title={`推理强度：${formatReasoningEffortLabel(msg.reasoningEffort)}`}
                            className="px-1.5 py-0.5 rounded font-mono text-[10px] font-medium leading-none whitespace-nowrap"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {formatReasoningEffortLabel(msg.reasoningEffort)}
                          </span>
                        )}
                        <CopyButton text={msg.content} title="复制回复" />
                      </div>
                    );
                  })()}
                </div>
              );
            })}

            {/* Active Streaming Turn (matches persisted frameless layout seamlessly) */}
            {streaming.active && (
              <div className="space-y-5 min-w-0 max-w-full">
                {(streaming.lastUserPrompt || streaming.lastUserAttachments.length > 0) && (
                  <div className="flex flex-col items-end min-w-0 max-w-full">
                    <div
                      className="max-w-[88%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-[1.65] break-words [overflow-wrap:anywhere] whitespace-pre-wrap"
                      style={{
                        backgroundColor: 'var(--bg-user-bubble)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <AttachmentThumbGrid
                        attachments={streaming.lastUserAttachments}
                        onPreview={setLightboxImage}
                      />
                      {streaming.lastUserPrompt}
                    </div>
                    {streaming.userMessageCreatedAt && (
                      <div
                        className="mt-1.5 flex items-center gap-1.5 pr-1 text-[11.5px] tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <span title={formatFullTimestamp(streaming.userMessageCreatedAt)}>
                          {formatMessageTime(streaming.userMessageCreatedAt)}
                        </span>
                        {streaming.lastUserPrompt && (
                          <CopyButton text={streaming.lastUserPrompt} title="复制消息" />
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-3 min-w-0 max-w-full">
                  <ExecutionTrace
                    steps={streaming.steps}
                    isStreaming={true}
                    startedAt={streaming.startedAt}
                    stageLabel={streaming.stageLabel}
                    defaultOpen={true}
                  />

                  {streaming.engineerText && (
                    <div className="min-w-0 max-w-full">
                      <MarkdownText content={streaming.engineerText} />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Stream Error + Retry */}
            {streaming.error && !streaming.active && (
              <div
                className="rounded-xl border p-3.5 flex items-start justify-between gap-3 min-w-0 max-w-full"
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
                  <div className="text-[12.5px] min-w-0" style={{ color: 'var(--status-danger)' }}>
                    <div className="font-semibold">生成中断</div>
                    <div className="mt-0.5 break-all [overflow-wrap:anywhere] opacity-90">
                      {streaming.error}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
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

      {/* Elevated Floating Composer */}
      <FloatingComposer
        input={input}
        onChangeInput={setInput}
        onSubmit={handleSubmit}
        onStopStreaming={onStopStreaming}
        isStreaming={streaming.active}
        isExample={isExample}
        selectedElement={selectedElement}
        onClearSelectedElement={() => setSelectedElement(null)}
        systemConfig={systemConfig}
        reasoningEffort={reasoningEffort}
        onChangeReasoningEffort={setReasoningEffort}
        contextUsage={contextUsage}
        isCompacting={isCompacting}
        onCompactContext={onCompactContext}
        attachments={attachments}
        pendingUploads={pendingUploads}
        uploadError={uploadError}
        onClearUploadError={() => setUploadError(null)}
        onAddImageFiles={(files) => void handleAddImageFiles(files)}
        onRemoveAttachment={handleRemoveAttachment}
        onPreviewImage={setLightboxImage}
      />

      {/* Restrained Lightbox Modal */}
      {lightboxImage && (
        <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
      )}
    </section>
  );
}
