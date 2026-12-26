import {
  type ChatAttachment,
  type ContextUsageInfo,
  type ReasoningEffort,
  type SelectedElementInfo,
  type SystemConfigInfo,
  UPLOAD_LIMITS,
} from '@atoms-demo/shared';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Crosshair,
  ImagePlus,
  Loader2,
  Minimize2,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFileSize } from '../../lib/uploads';
import { formatReasoningEffortLabel, formatTokenCount } from './format-time';

export interface PendingUploadItem {
  tempId: string;
  name: string;
  previewUrl: string;
}

interface FloatingComposerProps {
  variant?: 'chat' | 'launchpad';
  externalTextareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  isLaunching?: boolean;
  input: string;
  onChangeInput: (value: string) => void;
  onSubmit: () => void;
  onStopStreaming: () => void;
  isStreaming: boolean;
  isExample: boolean;
  selectedElement: SelectedElementInfo | null;
  onClearSelectedElement: () => void;
  systemConfig: SystemConfigInfo | null;
  reasoningEffort: ReasoningEffort;
  onChangeReasoningEffort: (effort: ReasoningEffort) => void;
  contextUsage: ContextUsageInfo | null;
  isCompacting: boolean;
  onCompactContext: () => void;
  attachments: ChatAttachment[];
  pendingUploads: PendingUploadItem[];
  uploadError: string | null;
  onClearUploadError: () => void;
  onAddImageFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onPreviewImage: (att: { url: string; name: string; size?: number }) => void;
}

const MIN_TEXTAREA_HEIGHT = 76;
const MAX_TEXTAREA_HEIGHT = 360;

const PROVIDER_LABELS: Record<'unsplash' | 'pexels' | 'wikimedia', string> = {
  unsplash: 'Unsplash',
  pexels: 'Pexels',
  wikimedia: 'Wikimedia',
};

const REASONING_OPTIONS: Array<{
  value: ReasoningEffort;
  shortLabel: string;
  title: string;
  description: string;
}> = [
  {
    value: 'high',
    shortLabel: 'High',
    title: '深度思考',
    description: '完整推理链，适合复杂架构与排查',
  },
  {
    value: 'medium',
    shortLabel: 'Medium',
    title: '均衡思考',
    description: '推理深度与响应速度均衡',
  },
  {
    value: 'low',
    shortLabel: 'Low',
    title: '轻量思考',
    description: '简短推理，适合常规局部修改',
  },
  {
    value: 'none',
    shortLabel: 'Off',
    title: '关闭思考最快',
    description: '跳过思考过程，秒级直出响应',
  },
];

function getContextSemanticColor(percent: number): string {
  if (percent > 80) return 'var(--status-danger)';
  if (percent >= 60) return 'var(--status-warning)';
  return 'var(--focus-ring)';
}

function ContextRingSvg({ percent, color }: { percent: number; color: string }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = 5;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      className="shrink-0 -rotate-90"
      aria-hidden="true"
    >
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        stroke="var(--border-strong)"
        strokeWidth="1.8"
        opacity="0.7"
      />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        style={{ transition: 'stroke-dashoffset 220ms ease, stroke 180ms ease' }}
      />
    </svg>
  );
}

export function FloatingComposer({
  variant = 'chat',
  externalTextareaRef,
  isLaunching = false,
  input,
  onChangeInput,
  onSubmit,
  onStopStreaming,
  isStreaming,
  isExample,
  selectedElement,
  onClearSelectedElement,
  systemConfig,
  reasoningEffort,
  onChangeReasoningEffort,
  contextUsage,
  isCompacting,
  onCompactContext,
  attachments,
  pendingUploads,
  uploadError,
  onClearUploadError,
  onAddImageFiles,
  onRemoveAttachment,
  onPreviewImage,
}: FloatingComposerProps) {
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = externalTextareaRef ?? internalTextareaRef;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const contextTriggerRef = useRef<HTMLDivElement>(null);
  const contextPopoverRef = useRef<HTMLDivElement>(null);
  const effortMenuRef = useRef<HTMLDivElement>(null);

  const isLaunchpad = variant === 'launchpad';
  const minHeight = isLaunchpad ? 92 : MIN_TEXTAREA_HEIGHT;

  const [manualHeight, setManualHeight] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [contextPopoverOpen, setContextPopoverOpen] = useState(false);
  const [summaryPreviewOpen, setSummaryPreviewOpen] = useState(false);
  const [effortMenuOpen, setEffortMenuOpen] = useState(false);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (!contextPopoverOpen && !effortMenuOpen) return;
    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        contextPopoverOpen &&
        !contextTriggerRef.current?.contains(target) &&
        !contextPopoverRef.current?.contains(target)
      ) {
        setContextPopoverOpen(false);
      }
      if (effortMenuOpen && effortMenuRef.current && !effortMenuRef.current.contains(target)) {
        setEffortMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setContextPopoverOpen(false);
        setEffortMenuOpen(false);
      }
    }
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextPopoverOpen, effortMenuOpen]);

  const totalImages = attachments.length + pendingUploads.length;
  const isUploading = pendingUploads.length > 0;
  const isBusy = isStreaming || isLaunching;
  const canSubmit = !isBusy && !isUploading && (Boolean(input.trim()) || attachments.length > 0);

  // Auto-grow textarea height smoothly unless user explicitly dragged to resize
  const inputLen = input.length;
  useEffect(() => {
    if (manualHeight !== null) return;
    const el = textareaRef.current;
    if (!el || inputLen < 0) return;
    el.style.height = `${minHeight}px`;
    const next = Math.min(Math.max(el.scrollHeight, minHeight), 200);
    el.style.height = `${next}px`;
  }, [inputLen, manualHeight, minHeight, textareaRef]);

  // Smooth vertical drag resize from top edge handle
  function handleResizeMouseDown(e: React.MouseEvent) {
    e.preventDefault();
    const el = textareaRef.current;
    if (!el) return;

    const startY = e.clientY;
    const startHeight = el.getBoundingClientRect().height;
    setIsResizing(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'ns-resize';

    function onMove(ev: MouseEvent) {
      const deltaY = startY - ev.clientY; // drag UP -> taller
      const nextHeight = Math.min(
        MAX_TEXTAREA_HEIGHT,
        Math.max(MIN_TEXTAREA_HEIGHT, Math.round(startHeight + deltaY)),
      );
      setManualHeight(nextHeight);
    }

    function onUp() {
      setIsResizing(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (fileList && fileList.length > 0) {
      onAddImageFiles(Array.from(fileList));
    }
    e.target.value = '';
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (isStreaming) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      onAddImageFiles(imageFiles);
    }
  }

  function handleDragEnter(e: React.DragEvent) {
    if (isStreaming) return;
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragActive(true);
  }

  function handleDragOver(e: React.DragEvent) {
    if (isStreaming) return;
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave(e: React.DragEvent) {
    if (isStreaming) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragActive(false);
    }
  }

  function handleDrop(e: React.DragEvent) {
    if (isStreaming) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragActive(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) {
      onAddImageFiles(files);
    }
  }

  const imageProviderName = systemConfig?.imageSearchProvider
    ? PROVIDER_LABELS[systemConfig.imageSearchProvider]
    : 'Wikimedia';
  const modelLabel = systemConfig ? `${systemConfig.provider} · ${systemConfig.model}` : 'DeepSeek';
  const effortLabel = formatReasoningEffortLabel(reasoningEffort);
  const modelTooltip = systemConfig
    ? `模型：${systemConfig.provider} / ${systemConfig.model}\n推理强度：${effortLabel}\n模式：${systemConfig.twoStagePlanner ? 'Planner + Engineer 两阶段协作' : '单阶段'}\n能力：多模态识图 + ${imageProviderName} 搜图工具\n上下文窗口：${formatTokenCount(systemConfig.contextWindowTokens)} tokens`
    : '正在读取模型配置...';

  const contextPercent = contextUsage?.percent ?? 0;
  const contextColor = getContextSemanticColor(contextPercent);
  const contextPercentDisplay = `${Math.round(contextPercent)}%`;

  return (
    <div
      className={
        isLaunchpad
          ? 'w-full relative min-w-0 max-w-full'
          : 'shrink-0 relative px-4 pb-4 pt-1 min-w-0 max-w-full'
      }
    >
      {/* Soft top fade gradient (chat timeline only) */}
      {!isLaunchpad && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-8 left-0 right-0 h-9"
          style={{
            background: 'linear-gradient(to top, var(--bg-canvas) 20%, transparent 100%)',
          }}
        />
      )}

      <div className={isLaunchpad ? 'max-w-[740px] mx-auto min-w-0' : 'max-w-2xl mx-auto min-w-0'}>
        {isExample && !isLaunchpad && (
          <div
            className="mb-2 px-3 py-1.5 rounded-xl text-[11.5px] flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="truncate">
              当前为预置示例 · 发送需求或编辑代码将自动 Fork 到你的工作区
            </span>
          </div>
        )}

        {uploadError && (
          <div
            data-testid="upload-error-banner"
            className="mb-2 px-3 py-1.5 rounded-xl border text-[11.5px] flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              borderColor: 'var(--status-danger-border)',
              color: 'var(--status-danger)',
            }}
          >
            <span className="truncate">{uploadError}</span>
            <button
              type="button"
              onClick={onClearUploadError}
              className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
              title="关闭提示"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Focus Glow Shell (Launchpad mode highlights gracefully on focus) */}
        <div
          className={isLaunchpad ? 'composer-launchpad-shell rounded-2xl' : ''}
          data-focused={isLaunchpad && (isFocused || isDragActive) ? 'true' : 'false'}
        >
          {/* Elevated Floating Composer Card */}
          <div
            data-testid="floating-composer"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className="relative z-10 rounded-2xl transition-all min-w-0 max-w-full"
            style={{
              backgroundColor: 'var(--bg-composer)',
              boxShadow: isDragActive
                ? '0 0 0 2px var(--focus-ring), var(--shadow-composer)'
                : 'var(--shadow-composer)',
            }}
          >
            {/* Subtle Drag & Drop Overlay */}
            {isDragActive && (
              <div
                data-testid="composer-drop-overlay"
                className="pointer-events-none absolute inset-0 z-20 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-1.5 backdrop-blur-[2px]"
                style={{
                  borderColor: 'var(--focus-ring)',
                  backgroundColor: 'var(--focus-soft)',
                  color: 'var(--focus-ring)',
                }}
              >
                <ImagePlus className="w-5 h-5" />
                <span className="text-[12.5px] font-medium">松开添加图片（最多 4 张）</span>
              </div>
            )}

            {/* Top-center vertical drag resize handle */}
            <div
              onMouseDown={handleResizeMouseDown}
              onDoubleClick={() => setManualHeight(null)}
              data-testid="composer-resize-handle"
              title="上下拖拽调整输入框高度（双击恢复默认）"
              className="h-3.5 w-full flex items-center justify-center cursor-ns-resize group select-none"
            >
              <div
                className={`h-1 rounded-full transition-all ${
                  isResizing
                    ? 'w-12 opacity-90'
                    : 'w-8 opacity-35 group-hover:w-11 group-hover:opacity-75'
                }`}
                style={{
                  backgroundColor: isResizing ? 'var(--focus-ring)' : 'var(--text-muted)',
                }}
              />
            </div>

            {/* Pending & Uploaded Image Thumbnails Strip */}
            {totalImages > 0 && (
              <div
                data-testid="composer-attachments-strip"
                className="px-3.5 pb-2 pt-0.5 flex flex-wrap items-center gap-2 min-w-0"
              >
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    data-testid="composer-attachment-item"
                    title={`${att.name} (${formatFileSize(att.size)})`}
                    className="group relative w-14 h-14 rounded-xl overflow-hidden border shrink-0 transition-transform hover:scale-[1.02]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewImage(att)}
                      className="w-full h-full block cursor-pointer focus:outline-none"
                    >
                      <img src={att.url} alt={att.name} className="w-full h-full object-cover" />
                    </button>
                    <button
                      type="button"
                      data-testid="remove-attachment-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveAttachment(att.id);
                      }}
                      title="移除图片"
                      className="absolute top-1 right-1 w-4.5 h-4.5 rounded-full bg-zinc-900/80 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}

                {pendingUploads.map((item) => (
                  <div
                    key={item.tempId}
                    data-testid="composer-attachment-uploading"
                    title={`正在上传 ${item.name}...`}
                    className="relative w-14 h-14 rounded-xl overflow-hidden border shrink-0"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-subtle)',
                    }}
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      className="w-full h-full object-cover opacity-50"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                      <Loader2 className="w-4 h-4 text-white animate-spin" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Selected Element Context Pill */}
            {selectedElement && (
              <div
                className="px-3.5 pb-1 flex items-center gap-2 min-w-0"
                data-testid="selected-element-pill"
              >
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium border max-w-full min-w-0"
                  style={{
                    backgroundColor: 'var(--focus-soft)',
                    borderColor: 'var(--focus-ring)',
                    color: 'var(--focus-ring)',
                  }}
                >
                  <Crosshair className="w-3 h-3 shrink-0" />
                  <span className="font-mono shrink-0">&lt;{selectedElement.tagName}&gt;</span>
                  {selectedElement.text && (
                    <span className="truncate max-w-[180px]">"{selectedElement.text}"</span>
                  )}
                  <button
                    type="button"
                    onClick={onClearSelectedElement}
                    className="ml-0.5 rounded-full p-0.5 hover:bg-black/10 cursor-pointer shrink-0"
                    title="移除选中元素上下文"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              </div>
            )}

            {/* Resizable Textarea */}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => onChangeInput(e.target.value)}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setIsFocused(false)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                // Ignore Enter during IME composition (e.g. Chinese pinyin selection)
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.metaKey || e.ctrlKey) {
                  e.preventDefault();
                  const el = e.currentTarget;
                  const start = el.selectionStart ?? input.length;
                  const end = el.selectionEnd ?? input.length;
                  const nextValue = `${input.slice(0, start)}\n${input.slice(end)}`;
                  onChangeInput(nextValue);
                  requestAnimationFrame(() => {
                    el.selectionStart = start + 1;
                    el.selectionEnd = start + 1;
                  });
                  return;
                }
                if (e.shiftKey || e.altKey) return;
                e.preventDefault();
                if (canSubmit) onSubmit();
              }}
              disabled={isBusy}
              data-testid="chat-input"
              placeholder={
                selectedElement
                  ? `描述你想如何调整选中的 <${selectedElement.tagName}> 元素...`
                  : attachments.length > 0
                    ? '描述你想如何参考或使用这些图片（留空可直接发送）...'
                    : isLaunchpad
                      ? '描述你想构建的全栈应用、交互与数据结构，支持粘贴/拖拽参考图，Enter 立即开造，⌘↵ 换行...'
                      : '描述你想构建的应用或修改需求，Enter 发送，⌘↵ 换行...'
              }
              className={`w-full resize-none bg-transparent px-4 pt-0.5 pb-2 leading-[1.65] focus:outline-none block ${
                isLaunchpad ? 'text-[14.5px]' : 'text-[13.5px]'
              }`}
              style={{
                color: 'var(--text-primary)',
                height: manualHeight !== null ? `${manualHeight}px` : `${minHeight}px`,
                minHeight: `${minHeight}px`,
                maxHeight: `${MAX_TEXTAREA_HEIGHT}px`,
              }}
            />

            {/* Hidden File Input */}
            <input
              ref={fileInputRef}
              type="file"
              accept={UPLOAD_LIMITS.ALLOWED_MIME_TYPES.join(',')}
              multiple
              onChange={handleFileInputChange}
              data-testid="chat-image-file-input"
              className="hidden"
            />

            {/* Bottom Toolbar: Image Upload + Shortcut Left + Context Ring + Model Badge & Submit Right */}
            <div className="relative px-3.5 pb-3 pt-1 flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  data-testid="upload-image-btn"
                  disabled={isStreaming || totalImages >= UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE}
                  onClick={() => fileInputRef.current?.click()}
                  title="上传参考图或素材，支持粘贴/拖拽，最多 4 张"
                  className="h-7 px-2 rounded-lg inline-flex items-center gap-1.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                  style={{
                    color: totalImages > 0 ? 'var(--focus-ring)' : 'var(--text-secondary)',
                  }}
                >
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                  {totalImages > 0 && (
                    <span className="font-mono text-[11px] tabular-nums">
                      {totalImages}/{UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE}
                    </span>
                  )}
                </button>

                <span
                  className="text-[11.5px] truncate hidden xl:inline-flex items-center gap-1"
                  title="Enter 发送 · ⌘↵ / Shift+Enter 换行"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <kbd
                    className="font-mono px-1.5 py-0.5 rounded text-[10px]"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    ↵
                  </kbd>
                  <span>发送</span>
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {/* Context Window Usage Indicator (Strictly placed directly before the Model Badge) */}
                {contextUsage && (
                  <div ref={contextTriggerRef} className="shrink-0">
                    <button
                      type="button"
                      data-testid="context-usage-trigger"
                      onClick={() => {
                        setEffortMenuOpen(false);
                        setContextPopoverOpen((v) => !v);
                      }}
                      title={`上下文占用 ${contextUsage.percent}% (${formatTokenCount(contextUsage.usedTokens)} / ${formatTokenCount(contextUsage.maxTokens)} tokens)，点击查看详情或手动压缩`}
                      className="h-7 px-2 rounded-full inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap select-none hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor: contextPopoverOpen
                          ? 'var(--bg-active)'
                          : 'var(--bg-subtle)',
                        color: contextPercent >= 60 ? contextColor : 'var(--text-secondary)',
                      }}
                    >
                      <ContextRingSvg percent={contextPercent} color={contextColor} />
                      <span>{contextPercentDisplay}</span>
                    </button>
                  </div>
                )}

                {/* Context Window Usage Popover (Anchored to full toolbar width so it never clips left/right) */}
                {contextUsage && contextPopoverOpen && (
                  <div
                    ref={contextPopoverRef}
                    data-testid="context-usage-popover"
                    className="absolute bottom-full right-3.5 mb-2 w-[316px] max-w-[calc(100%-28px)] rounded-xl border p-3.5 z-40"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      boxShadow: 'var(--shadow-md)',
                    }}
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="text-[12.5px] font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          上下文窗口占用
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          {contextUsage.isEstimated ? '估算' : '实测'}
                        </span>
                      </div>
                      <span
                        className="font-mono text-[12px] font-semibold tabular-nums"
                        style={{ color: contextColor }}
                      >
                        {contextUsage.percent.toFixed(1)}%
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div
                      className="mt-2 h-1.5 w-full rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(2, Math.min(100, contextUsage.percent))}%`,
                          backgroundColor: contextColor,
                        }}
                      />
                    </div>

                    <div
                      className="mt-1.5 text-[11.5px] font-mono tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      已用 {formatTokenCount(contextUsage.usedTokens)} /{' '}
                      {formatTokenCount(contextUsage.maxTokens)} tokens (
                      {contextUsage.percent.toFixed(1)}%)
                    </div>

                    {/* Breakdown */}
                    <div
                      className="mt-3 pt-2.5 border-t space-y-1.5 text-[11.5px]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center gap-1.5"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--focus-ring)' }}
                          />
                          System 与文件索引
                        </span>
                        <span
                          className="font-mono tabular-nums"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {formatTokenCount(contextUsage.breakdown.systemAndFilesTokens)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center gap-1.5"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--status-success)' }}
                          />
                          已压缩摘要
                        </span>
                        <span
                          className="font-mono tabular-nums"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {formatTokenCount(contextUsage.breakdown.summaryTokens)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center gap-1.5"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: 'var(--status-warning)' }}
                          />
                          未压缩对话历史 ({contextUsage.activeMessageCount} 条)
                        </span>
                        <span
                          className="font-mono tabular-nums"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {formatTokenCount(contextUsage.breakdown.historyTokens)}
                        </span>
                      </div>
                    </div>

                    {/* Compacted Archive Summary Preview */}
                    <div
                      className="mt-2.5 pt-2.5 border-t"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span style={{ color: 'var(--text-muted)' }}>
                          已归档压缩{' '}
                          <strong
                            className="font-mono tabular-nums"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {contextUsage.compactedCount}
                          </strong>{' '}
                          条早期对话
                        </span>
                        {contextUsage.hasSummary && contextUsage.summaryPreview && (
                          <button
                            type="button"
                            onClick={() => setSummaryPreviewOpen((v) => !v)}
                            className="inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer hover:underline"
                            style={{ color: 'var(--focus-ring)' }}
                          >
                            <span>{summaryPreviewOpen ? '收起摘要' : '查看摘要'}</span>
                            {summaryPreviewOpen ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        )}
                      </div>

                      {summaryPreviewOpen && contextUsage.summaryPreview && (
                        <div
                          data-testid="context-summary-preview"
                          className="mt-2 rounded-lg border p-2.5 max-h-36 overflow-y-auto trace-scroll text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                          style={{
                            backgroundColor: 'var(--bg-code)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {contextUsage.summaryPreview}
                        </div>
                      )}
                    </div>

                    {/* Manual Compact Button */}
                    <div className="mt-3">
                      <button
                        type="button"
                        data-testid="manual-compact-btn"
                        disabled={!contextUsage.canCompact || isStreaming || isCompacting}
                        onClick={onCompactContext}
                        className="w-full h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {isCompacting ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>正在压缩上下文...</span>
                          </>
                        ) : (
                          <>
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span>手动压缩上下文</span>
                          </>
                        )}
                      </button>
                      {!contextUsage.canCompact && contextUsage.compactDisabledReason && (
                        <p
                          className="mt-1.5 text-[10.5px] leading-snug text-center"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {contextUsage.compactDisabledReason}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Active Model Badge + Reasoning Effort Selector */}
                <div ref={effortMenuRef} className="relative shrink-0">
                  <div
                    data-testid="model-badge"
                    title={modelTooltip}
                    className="h-7 inline-flex items-center rounded-full text-[11px] font-medium select-none transition-colors whitespace-nowrap"
                    style={{
                      backgroundColor: effortMenuOpen ? 'var(--bg-active)' : 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-2">
                      <Cpu className="w-3 h-3 shrink-0" style={{ color: 'var(--focus-ring)' }} />
                      <span className="font-mono text-[11px] tracking-tight">{modelLabel}</span>
                    </span>
                    <span
                      className="h-3.5 w-px shrink-0"
                      style={{ backgroundColor: 'var(--border-strong)' }}
                    />
                    <button
                      type="button"
                      data-testid="reasoning-effort-trigger"
                      disabled={isStreaming}
                      onClick={() => {
                        setContextPopoverOpen(false);
                        setEffortMenuOpen((v) => !v);
                      }}
                      title="切换模型推理强度"
                      className="h-full pl-2 pr-2 rounded-r-full inline-flex items-center gap-1 font-mono text-[11px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[var(--bg-hover)]"
                      style={{
                        color:
                          reasoningEffort === 'none' ? 'var(--text-muted)' : 'var(--text-primary)',
                      }}
                    >
                      <span>{effortLabel}</span>
                      <ChevronDown
                        className="w-3 h-3 shrink-0 opacity-70"
                        style={{ color: 'var(--text-muted)' }}
                      />
                    </button>
                  </div>

                  {effortMenuOpen && (
                    <div
                      data-testid="reasoning-effort-menu"
                      className="absolute bottom-full right-0 mb-2 w-[244px] rounded-xl border p-1.5 z-40"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        boxShadow: 'var(--shadow-md)',
                      }}
                    >
                      <div
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-b mb-1"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span
                          className="text-[11.5px] font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          推理强度
                        </span>
                        <span
                          className="text-[10.5px] font-mono truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {systemConfig?.model || 'deepseek-flash'}
                        </span>
                      </div>

                      <div className="space-y-0.5">
                        {REASONING_OPTIONS.map((opt) => {
                          const selected = opt.value === reasoningEffort;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              data-testid={`reasoning-effort-option-${opt.value}`}
                              onClick={() => {
                                onChangeReasoningEffort(opt.value);
                                setEffortMenuOpen(false);
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer flex items-start justify-between gap-2 hover:bg-[var(--bg-hover)]"
                              style={{
                                backgroundColor: selected ? 'var(--bg-subtle)' : 'transparent',
                              }}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="font-mono text-[11.5px] font-semibold"
                                    style={{ color: 'var(--text-primary)' }}
                                  >
                                    {opt.shortLabel}
                                  </span>
                                  <span
                                    className="text-[11.5px]"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    · {opt.title}
                                  </span>
                                </div>
                                <p
                                  className="mt-0.5 text-[10.5px] leading-snug"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  {opt.description}
                                </p>
                              </div>
                              {selected && (
                                <Check
                                  className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                  style={{ color: 'var(--focus-ring)' }}
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Circular Submit / Stop Action Button */}
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={onStopStreaming}
                    data-testid="stop-btn"
                    title="中止生成"
                    className="w-8 h-8 rounded-full flex items-center justify-center transition-opacity hover:opacity-90 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--status-danger)',
                      color: '#ffffff',
                    }}
                  >
                    <Square className="w-3 h-3 fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onSubmit}
                    disabled={!canSubmit}
                    data-testid="send-btn"
                    title={isLaunching ? '正在初始化工作区...' : '发送消息 (Enter)'}
                    className="w-8 h-8 rounded-full flex items-center justify-center transition-all disabled:opacity-35 hover:opacity-90 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--accent-bg)',
                      color: 'var(--accent-fg)',
                    }}
                  >
                    {isLaunching ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowUp className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
