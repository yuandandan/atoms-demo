import {
  type ChatAttachment,
  type SelectedElementInfo,
  type SystemConfigInfo,
  UPLOAD_LIMITS,
} from '@atoms-demo/shared';
import { ArrowUp, Cpu, Crosshair, ImagePlus, Loader2, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFileSize } from '../../lib/uploads';

export interface PendingUploadItem {
  tempId: string;
  name: string;
  previewUrl: string;
}

interface FloatingComposerProps {
  input: string;
  onChangeInput: (value: string) => void;
  onSubmit: () => void;
  onStopStreaming: () => void;
  isStreaming: boolean;
  isExample: boolean;
  selectedElement: SelectedElementInfo | null;
  onClearSelectedElement: () => void;
  systemConfig: SystemConfigInfo | null;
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

export function FloatingComposer({
  input,
  onChangeInput,
  onSubmit,
  onStopStreaming,
  isStreaming,
  isExample,
  selectedElement,
  onClearSelectedElement,
  systemConfig,
  attachments,
  pendingUploads,
  uploadError,
  onClearUploadError,
  onAddImageFiles,
  onRemoveAttachment,
  onPreviewImage,
}: FloatingComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  const [manualHeight, setManualHeight] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);

  const totalImages = attachments.length + pendingUploads.length;
  const isUploading = pendingUploads.length > 0;
  const canSubmit =
    !isStreaming && !isUploading && (Boolean(input.trim()) || attachments.length > 0);

  // Auto-grow textarea height smoothly unless user explicitly dragged to resize
  const inputLen = input.length;
  useEffect(() => {
    if (manualHeight !== null) return;
    const el = textareaRef.current;
    if (!el || inputLen < 0) return;
    el.style.height = `${MIN_TEXTAREA_HEIGHT}px`;
    const next = Math.min(Math.max(el.scrollHeight, MIN_TEXTAREA_HEIGHT), 180);
    el.style.height = `${next}px`;
  }, [inputLen, manualHeight]);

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
  const modelTooltip = systemConfig
    ? `模型：${systemConfig.provider} / ${systemConfig.model}\n模式：${systemConfig.twoStagePlanner ? 'Planner + Engineer 两阶段协作' : '单阶段'}\n能力：多模态识图 + ${imageProviderName} 搜图工具\n最大工具步数：${systemConfig.agentMaxSteps} 步`
    : '正在读取模型配置...';

  return (
    <div className="shrink-0 relative px-4 pb-4 pt-1 min-w-0 max-w-full">
      {/* Soft top fade gradient (no hard border-t divider) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-8 left-0 right-0 h-9"
        style={{
          background: 'linear-gradient(to top, var(--bg-canvas) 20%, transparent 100%)',
        }}
      />

      <div className="max-w-2xl mx-auto min-w-0">
        {isExample && (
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

        {/* Elevated Floating Composer Card */}
        <div
          data-testid="floating-composer"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="relative rounded-2xl transition-all min-w-0 max-w-full"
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
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                if (canSubmit) onSubmit();
              }
            }}
            disabled={isStreaming}
            data-testid="chat-input"
            placeholder={
              selectedElement
                ? `描述你想如何调整选中的 <${selectedElement.tagName}> 元素...`
                : attachments.length > 0
                  ? '描述你想如何参考或使用这些图片（留空可直接发送）...'
                  : '描述你想构建的应用或修改需求，支持粘贴/拖拽图片，⌘↵ 发送...'
            }
            className="w-full resize-none bg-transparent px-4 pt-0.5 pb-2 text-[13.5px] leading-[1.6] focus:outline-none block"
            style={{
              color: 'var(--text-primary)',
              height: manualHeight !== null ? `${manualHeight}px` : `${MIN_TEXTAREA_HEIGHT}px`,
              minHeight: `${MIN_TEXTAREA_HEIGHT}px`,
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

          {/* Bottom Toolbar: Image Upload + Shortcut Left + Model Badge & Submit Right */}
          <div className="px-3.5 pb-3 pt-1 flex items-center justify-between gap-2 min-w-0">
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
                className="text-[11.5px] truncate hidden sm:inline-flex items-center gap-1"
                style={{ color: 'var(--text-muted)' }}
              >
                <kbd
                  className="font-mono px-1.5 py-0.5 rounded text-[10px]"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  ⌘↵
                </kbd>
                <span>发送</span>
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {/* Active Model Badge */}
              <div
                data-testid="model-badge"
                title={modelTooltip}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium select-none transition-colors"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Cpu className="w-3 h-3 shrink-0" style={{ color: 'var(--focus-ring)' }} />
                <span className="font-mono text-[11px] tracking-tight">{modelLabel}</span>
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
                  title="发送消息 (⌘↵)"
                  className="w-8 h-8 rounded-full flex items-center justify-center transition-all disabled:opacity-35 hover:opacity-90 cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'var(--accent-bg)',
                    color: 'var(--accent-fg)',
                  }}
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
