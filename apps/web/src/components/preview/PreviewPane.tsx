import {
  BRIDGE_PREFIX,
  type FileMap,
  type PreviewErrorInfo,
  type SelectedElementInfo,
} from '@atoms-demo/shared';
import { SandpackPreview, SandpackProvider, useSandpack } from '@codesandbox/sandpack-react';
import {
  AlertTriangle,
  Crosshair,
  ExternalLink,
  Monitor,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sparkles,
  Tablet,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppDataBridge } from '../../lib/db-bridge';
import {
  SANDPACK_BASE_OPTIONS,
  buildSandpackFiles,
  resolveSandpackConfig,
} from '../../lib/sandpack-files';
import { type ViewportSize, useWorkspaceStore } from '../../stores/workspace';
import { BuildingCanvas } from '../launchpad/BuildingCanvas';

interface PreviewPaneProps {
  projectId: string;
  files: FileMap;
  deploymentSlug: string | null;
  isInitialTemplate?: boolean;
  onResolveError: (err: PreviewErrorInfo) => void;
  onExitVersionPreview: () => void;
  onRollbackVersion: (versionNumber: number) => void;
  onDbMutated?: () => void;
}

/**
 * Keeps Sandpack's virtual files incrementally synced without tearing down the bundler iframe,
 * and captures Sandpack compile/bundler errors into the store.
 */
function SandpackLiveBridge({
  initialFiles,
  sandpackFiles,
  selectMode,
  onCompileError,
}: {
  initialFiles: Record<string, { code: string }>;
  sandpackFiles: Record<string, { code: string }>;
  selectMode: boolean;
  onCompileError: (err: PreviewErrorInfo) => void;
}) {
  const { sandpack } = useSandpack();
  const prevFilesRef = useRef<Record<string, string>>(
    Object.fromEntries(Object.entries(initialFiles).map(([k, v]) => [k, v.code])),
  );

  useEffect(() => {
    const prev = prevFilesRef.current;
    for (const [path, { code }] of Object.entries(sandpackFiles)) {
      if (prev[path] !== code) {
        sandpack.updateFile(path, code);
        prev[path] = code;
      }
    }
    for (const oldPath of Object.keys(prev)) {
      if (!sandpackFiles[oldPath]) {
        sandpack.deleteFile(oldPath);
        delete prev[oldPath];
      }
    }
  }, [sandpack, sandpackFiles]);

  // Capture Sandpack compiler/bundler errors
  useEffect(() => {
    const err = sandpack.error;
    if (err?.message) {
      onCompileError({
        source: 'compile',
        message: err.message,
        file: err.path || undefined,
        line: err.line || undefined,
        column: err.column || undefined,
      });
    }
  }, [sandpack.error, onCompileError]);

  // Broadcast Select Element mode to preview iframe
  useEffect(() => {
    const iframes = document.querySelectorAll<HTMLIFrameElement>('iframe.sp-preview-iframe');
    for (const frame of iframes) {
      try {
        frame.contentWindow?.postMessage(
          {
            prefix: BRIDGE_PREFIX,
            type: 'TOGGLE_SELECT_MODE',
            enabled: selectMode,
          },
          '*',
        );
      } catch {
        // ignore
      }
    }
  }, [selectMode]);

  return null;
}

export function PreviewPane({
  projectId,
  files,
  deploymentSlug,
  isInitialTemplate = false,
  onResolveError,
  onExitVersionPreview,
  onRollbackVersion,
  onDbMutated,
}: PreviewPaneProps) {
  useAppDataBridge(projectId, onDbMutated);
  const {
    viewport,
    setViewport,
    selectMode,
    setSelectMode,
    setSelectedElement,
    previewErrors,
    pushPreviewError,
    clearPreviewErrors,
    previewNonce,
    bumpPreviewNonce,
    previewingVersion,
    streaming,
  } = useWorkspaceStore();

  const sandpackConfig = useMemo(() => resolveSandpackConfig(files), [files]);
  const sandpackFiles = useMemo(() => buildSandpackFiles(files, projectId), [files, projectId]);

  // Keep a stable initial files snapshot per (projectId, previewNonce, template, deps) so SandpackProvider
  // does not tear down on code edits, but cleanly remounts when framework or package dependencies change.
  const providerKey = `${projectId}-${previewNonce}-${sandpackConfig.template}-${sandpackConfig.depsKey}`;
  const [bridgeReady, setBridgeReady] = useState(false);
  const [manualPeekPreview, setManualPeekPreview] = useState(false);

  useEffect(() => {
    if (providerKey) {
      setBridgeReady(false);
      setManualPeekPreview(false);
    }
  }, [providerKey]);

  // Reset manual peek when a new initial build starts
  useEffect(() => {
    if (streaming.active && isInitialTemplate) {
      setManualPeekPreview(false);
    }
  }, [streaming.active, isInitialTemplate]);

  const showBuildingCanvas = isInitialTemplate && !manualPeekPreview;

  const initialFilesRef = useRef<{ key: string; files: Record<string, { code: string }> }>({
    key: '',
    files: {},
  });
  if (initialFilesRef.current.key !== providerKey && Object.keys(sandpackFiles).length > 0) {
    initialFilesRef.current = { key: providerKey, files: sandpackFiles };
  }
  const initialSandpackFiles = initialFilesRef.current.files;

  // Listen for postMessage events from src/lib/preview-bridge.ts inside iframe
  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      const payload = event.data;
      if (!payload || payload.prefix !== BRIDGE_PREFIX) return;

      if (payload.type === 'RUNTIME_ERROR' && payload.error) {
        pushPreviewError(payload.error as PreviewErrorInfo);
      } else if (payload.type === 'ELEMENT_SELECTED' && payload.info) {
        setSelectedElement(payload.info as SelectedElementInfo);
        setSelectMode(false);
      } else if (payload.type === 'SELECT_MODE_CANCELLED') {
        setSelectMode(false);
      } else if (payload.type === 'BRIDGE_READY') {
        setBridgeReady(true);
        if (selectMode) {
          // Re-sync select mode if iframe reloaded
          const iframes = document.querySelectorAll<HTMLIFrameElement>('iframe.sp-preview-iframe');
          for (const frame of iframes) {
            frame.contentWindow?.postMessage(
              { prefix: BRIDGE_PREFIX, type: 'TOGGLE_SELECT_MODE', enabled: true },
              '*',
            );
          }
        }
      }
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [pushPreviewError, selectMode, setSelectMode, setSelectedElement]);

  const viewportOptions: Array<{ key: ViewportSize; label: string; icon: typeof Monitor }> = [
    { key: 'desktop', label: '桌面', icon: Monitor },
    { key: 'tablet', label: '平板', icon: Tablet },
    { key: 'mobile', label: '手机', icon: Smartphone },
  ];

  const frameWidthClass =
    viewport === 'mobile'
      ? 'w-[390px] max-w-full'
      : viewport === 'tablet'
        ? 'w-[768px] max-w-full'
        : 'w-full';

  const latestError = previewErrors[previewErrors.length - 1] ?? null;

  const openWindowHref = deploymentSlug ? `/share/${deploymentSlug}` : `/preview/${projectId}`;

  return (
    <div
      className="h-full flex flex-col min-w-0 relative"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Browser-Style Preview Control Bar */}
      <div
        className="h-10 shrink-0 border-b px-3 flex items-center justify-between gap-2"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              clearPreviewErrors();
              bumpPreviewNonce();
            }}
            title="刷新预览"
            data-testid="preview-refresh-btn"
            className="h-7 w-7 rounded-md border flex items-center justify-center transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {/* Viewport Switcher */}
          <div
            className="flex items-center p-0.5 rounded-md border"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {viewportOptions.map((opt) => {
              const Icon = opt.icon;
              const active = viewport === opt.key;
              return (
                <button
                  key={opt.key}
                  onClick={() => setViewport(opt.key)}
                  title={opt.label}
                  data-testid={`viewport-${opt.key}`}
                  className="h-6 px-2 rounded flex items-center gap-1 text-[11px] font-medium transition-all cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: active ? 'var(--shadow-xs)' : 'none',
                  }}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Address Bar Pill */}
        <div
          title={deploymentSlug ? `已发布链接：/share/${deploymentSlug}` : '实时互动预览'}
          className="hidden md:flex items-center gap-1.5 h-7 px-3 rounded-md border text-[11.5px] max-w-[260px] truncate"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
          <span className="truncate">
            {deploymentSlug ? `/share/${deploymentSlug}` : '实时预览'}
          </span>
        </div>

        {/* Right Controls: Select Element + Open in New Window */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setSelectMode(!selectMode)}
            data-testid="select-element-btn"
            title="在预览页点选任意区域进行定向修改"
            className="h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: selectMode ? 'var(--focus-soft)' : 'var(--bg-surface)',
              borderColor: selectMode ? 'var(--focus-ring)' : 'var(--border-subtle)',
              color: selectMode ? 'var(--focus-ring)' : 'var(--text-secondary)',
            }}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>{selectMode ? '点选元素中...' : '点选修改'}</span>
          </button>

          <a
            href={openWindowHref}
            target="_blank"
            rel="noreferrer"
            title="独立新窗口打开预览"
            className="h-7 w-7 rounded-md border flex items-center justify-center transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Version Preview Banner */}
      {previewingVersion !== null && (
        <div
          className="shrink-0 px-3.5 py-2 border-b flex items-center justify-between gap-2 text-[12px]"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning)',
          }}
        >
          <span className="font-medium">
            正在只读预览历史快照 <span className="font-mono">v{previewingVersion}</span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={onExitVersionPreview}
              className="h-6 px-2.5 rounded border text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              返回最新
            </button>
            <button
              onClick={() => onRollbackVersion(previewingVersion)}
              className="h-6 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-bg)',
                color: 'var(--accent-fg)',
              }}
            >
              <RotateCcw className="w-3 h-3" />
              回滚到此版本
            </button>
          </div>
        </div>
      )}

      {/* Sandpack Canvas + Theme-Adaptive Live Building Overlay */}
      <div className="flex-1 min-h-0 p-3 flex justify-center overflow-hidden relative">
        <div
          className={`${frameWidthClass} h-full rounded-xl border overflow-hidden transition-all duration-200 relative ${bridgeReady ? 'atoms-preview-ready' : ''}`}
          style={{
            borderColor: selectMode ? 'var(--focus-ring)' : 'var(--border-subtle)',
            boxShadow: 'var(--shadow-sm)',
            backgroundColor: showBuildingCanvas ? 'var(--bg-canvas)' : '#ffffff',
          }}
        >
          {Object.keys(initialSandpackFiles).length > 0 && (
            <SandpackProvider
              key={providerKey}
              template={sandpackConfig.template}
              files={initialSandpackFiles}
              customSetup={sandpackConfig.customSetup}
              options={SANDPACK_BASE_OPTIONS}
            >
              <SandpackLiveBridge
                initialFiles={initialSandpackFiles}
                sandpackFiles={sandpackFiles}
                selectMode={selectMode}
                onCompileError={pushPreviewError}
              />
              <SandpackPreview
                showNavigator={false}
                showRefreshButton={false}
                showOpenInCodeSandbox={false}
                showSandpackErrorOverlay={false}
              />
            </SandpackProvider>
          )}

          {/* Theme-Adaptive AI Building Canvas before first business app renders */}
          {showBuildingCanvas && (
            <BuildingCanvas
              isStreaming={streaming.active}
              stage={streaming.stage}
              stageLabel={streaming.stageLabel}
              startedAt={streaming.startedAt}
              steps={streaming.steps}
              onPeekPreview={() => setManualPeekPreview(true)}
            />
          )}

          {/* Return to Building Canvas pill when user manually peeked during initial build */}
          {!showBuildingCanvas && isInitialTemplate && streaming.active && (
            <button
              type="button"
              onClick={() => setManualPeekPreview(false)}
              className="absolute bottom-3.5 right-3.5 z-20 h-7 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer shadow-sm"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <Sparkles className="w-3 h-3" style={{ color: 'var(--focus-ring)' }} />
              <span>返回构建画布</span>
            </button>
          )}
        </div>
      </div>

      {/* Restrained Floating Issue Report & One-Click Resolve Bar */}
      {latestError && (
        <div className="absolute bottom-5 left-5 right-5 z-20 flex justify-center pointer-events-none">
          <div
            data-testid="resolve-error-bar"
            className="pointer-events-auto max-w-2xl w-full rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--status-danger-border)',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  color: 'var(--status-danger)',
                }}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[11px] font-semibold"
                    style={{ color: 'var(--status-danger)' }}
                  >
                    {latestError.source === 'compile' ? '页面构建报错' : '页面运行报错'}
                  </span>
                  {previewErrors.length > 1 && (
                    <span
                      className="text-[10.5px] font-mono"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      +{previewErrors.length - 1} more
                    </span>
                  )}
                </div>
                <p
                  className="text-[12px] font-mono truncate mt-0.5"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {latestError.message}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={clearPreviewErrors}
                title="忽略此报错"
                className="h-7 w-7 rounded-md flex items-center justify-center cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => onResolveError(latestError)}
                disabled={streaming.active}
                data-testid="resolve-btn"
                className="h-7 px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-bg)',
                  color: 'var(--accent-fg)',
                }}
              >
                <Wrench className="w-3 h-3" />
                <span>一键修复</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
