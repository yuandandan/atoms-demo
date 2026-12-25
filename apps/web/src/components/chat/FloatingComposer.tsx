import type { SelectedElementInfo, SystemConfigInfo } from '@atoms-demo/shared';
import { ArrowUp, Cpu, Crosshair, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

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
}

const MIN_TEXTAREA_HEIGHT = 76;
const MAX_TEXTAREA_HEIGHT = 360;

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
}: FloatingComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [manualHeight, setManualHeight] = useState<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);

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

  const modelLabel = systemConfig ? `${systemConfig.provider} · ${systemConfig.model}` : 'DeepSeek';
  const modelTooltip = systemConfig
    ? `模型：${systemConfig.provider} / ${systemConfig.model}\n模式：${systemConfig.twoStagePlanner ? 'Planner + Engineer 两阶段协作' : '单阶段'}\n最大工具步数：${systemConfig.agentMaxSteps} 步`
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

        {/* Elevated Floating Composer Card */}
        <div
          data-testid="floating-composer"
          className="relative rounded-2xl transition-shadow min-w-0 max-w-full"
          style={{
            backgroundColor: 'var(--bg-composer)',
            boxShadow: 'var(--shadow-composer)',
          }}
        >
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
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                onSubmit();
              }
            }}
            disabled={isStreaming}
            data-testid="chat-input"
            placeholder={
              selectedElement
                ? `描述你想如何调整选中的 <${selectedElement.tagName}> 元素...`
                : '描述你想构建的应用或修改需求，⌘↵ 发送...'
            }
            className="w-full resize-none bg-transparent px-4 pt-0.5 pb-2 text-[13.5px] leading-[1.6] focus:outline-none block"
            style={{
              color: 'var(--text-primary)',
              height: manualHeight !== null ? `${manualHeight}px` : `${MIN_TEXTAREA_HEIGHT}px`,
              minHeight: `${MIN_TEXTAREA_HEIGHT}px`,
              maxHeight: `${MAX_TEXTAREA_HEIGHT}px`,
            }}
          />

          {/* Bottom Toolbar: Hint Left + Model Badge & Circular Submit Right */}
          <div className="px-3.5 pb-3 pt-1 flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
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
                  onClick={onSubmit}
                  disabled={!input.trim()}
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
