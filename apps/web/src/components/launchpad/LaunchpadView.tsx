import {
  type ChatAttachment,
  type ContextUsageInfo,
  DEFAULT_IMAGE_ONLY_PROMPT,
  type SandboxMode,
  UPLOAD_LIMITS,
} from '@atoms-demo/shared';
import {
  ArrowRight,
  Box,
  Database,
  Eye,
  Globe,
  Layers,
  PanelLeftOpen,
  Rocket,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatFileSize, validateImageFile } from '../../lib/uploads';
import { useWorkspaceStore } from '../../stores/workspace';
import { FloatingComposer } from '../chat/FloatingComposer';
import type { ProjectListItem } from '../layout/TopToolbar';
import { AtomOrbitEmblem } from './AtomOrbitEmblem';
import { InspirationGallery } from './InspirationGallery';
import { ProjectShowcaseSection } from './ProjectShowcaseSection';
import type { InspirationTemplate } from './inspiration-data';

interface StagedImageItem {
  id: string;
  file: File;
  name: string;
  size: number;
  mimeType: ChatAttachment['mimeType'];
  previewUrl: string;
}

interface LaunchpadViewProps {
  projects: ProjectListItem[];
  emptyProject: {
    id: string;
    name: string;
    contextUsage: ContextUsageInfo;
  } | null;
  isLaunching: boolean;
  onLaunchBuild: (prompt: string, stagedFiles: File[], sandboxMode: SandboxMode) => Promise<void>;
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onTogglePauseDeployment?: (projectId: string, currentlyPaused: boolean) => Promise<void>;
  onEnterIde?: () => void;
}

const CAPABILITY_BADGES = [
  { label: '实时可视化预览', icon: Layers, color: '#3b82f6' },
  { label: '自带数据存储', icon: Database, color: '#10b981' },
  { label: '看图做页面', icon: Eye, color: '#8b5cf6' },
  { label: '一键发布分享', icon: Rocket, color: '#f59e0b' },
] as const;

export function LaunchpadView({
  projects,
  emptyProject,
  isLaunching,
  onLaunchBuild,
  onSelectProject,
  onDeleteProject,
  onTogglePauseDeployment,
  onEnterIde,
}: LaunchpadViewProps) {
  const {
    theme,
    systemConfig,
    reasoningEffort,
    setReasoningEffort,
    preferredSandboxMode,
    setPreferredSandboxMode,
  } = useWorkspaceStore();
  const isDark = theme === 'dark';
  const containerAvailable = Boolean(systemConfig?.containerSandboxAvailable);
  const activeSandboxMode: SandboxMode = containerAvailable ? preferredSandboxMode : 'browser';
  const sandboxLimits = systemConfig?.sandboxLimits;

  const [input, setInput] = useState('');
  const [stagedImages, setStagedImages] = useState<StagedImageItem[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name: string;
    size?: number;
  } | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const mouseGlowRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stagedRef = useRef<StagedImageItem[]>([]);
  stagedRef.current = stagedImages;

  // Revoke object URLs on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      for (const item of stagedRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxImage) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setLightboxImage(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImage]);

  // Smooth 60fps mouse-follow ambient glow without React re-renders
  function handleCanvasMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const glow = mouseGlowRef.current;
    const container = canvasRef.current;
    if (!glow || !container) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    glow.style.transform = `translate3d(${x - 260}px, ${y - 260}px, 0)`;
    glow.style.opacity = '1';
  }

  function handleCanvasMouseLeave() {
    if (mouseGlowRef.current) {
      mouseGlowRef.current.style.opacity = '0';
    }
  }

  function handleAddImageFiles(files: File[]) {
    if (files.length === 0) return;
    setUploadError(null);

    const remaining = UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE - stagedImages.length;
    if (remaining <= 0) {
      setUploadError(`单条消息最多附带 ${UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE} 张图片`);
      return;
    }

    const accepted = files.slice(0, remaining);
    if (files.length > remaining) {
      setUploadError(
        `最多附带 ${UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE} 张图片，已选取前 ${remaining} 张`,
      );
    }

    const nextItems: StagedImageItem[] = [];
    for (const file of accepted) {
      const err = validateImageFile(file);
      if (err) {
        setUploadError(err);
        continue;
      }
      nextItems.push({
        id: `staged_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name || 'image.png',
        size: file.size,
        mimeType: file.type.toLowerCase() as ChatAttachment['mimeType'],
        previewUrl: URL.createObjectURL(file),
      });
    }

    if (nextItems.length > 0) {
      setStagedImages((prev) =>
        [...prev, ...nextItems].slice(0, UPLOAD_LIMITS.MAX_ATTACHMENTS_PER_MESSAGE),
      );
    }
  }

  function handleRemoveAttachment(id: string) {
    setStagedImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
    setUploadError(null);
  }

  // Expose staged images as ChatAttachment-compatible thumbnails to FloatingComposer
  const composerAttachments: ChatAttachment[] = useMemo(
    () =>
      stagedImages.map((item) => ({
        id: item.id,
        url: item.previewUrl,
        name: item.name,
        mimeType: item.mimeType,
        size: item.size,
      })),
    [stagedImages],
  );

  // Provide clean baseline context usage ring on Launchpad so toolbar stays consistent with IDE
  const launchpadContextUsage: ContextUsageInfo = useMemo(() => {
    if (emptyProject?.contextUsage) return emptyProject.contextUsage;
    const maxTokens = systemConfig?.contextWindowTokens ?? 131_072;
    const baseSystemTokens = 2_400;
    const pct = Number(((baseSystemTokens / maxTokens) * 100).toFixed(1));
    return {
      usedTokens: baseSystemTokens,
      maxTokens,
      percent: pct,
      compactedCount: 0,
      activeMessageCount: 0,
      totalMessageCount: 0,
      hasSummary: false,
      canCompact: false,
      compactDisabledReason: '发送首条需求开始对话后，即可查看对话记忆统计',
      isEstimated: true,
      breakdown: {
        systemAndFilesTokens: baseSystemTokens,
        summaryTokens: 0,
        historyTokens: 0,
      },
    };
  }, [emptyProject, systemConfig]);

  async function handleSubmit() {
    if (isLaunching) return;
    const trimmed = input.trim();
    if (!trimmed && stagedImages.length === 0) return;

    const finalPrompt = trimmed || DEFAULT_IMAGE_ONLY_PROMPT;
    const filesToUpload = stagedImages.map((s) => s.file);

    await onLaunchBuild(finalPrompt, filesToUpload, activeSandboxMode);
  }

  function handleFillPrompt(tpl: InspirationTemplate) {
    setInput(tpl.prompt);
    if (containerAvailable) {
      setPreferredSandboxMode(tpl.recommendedMode);
    }
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(tpl.prompt.length, tpl.prompt.length);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  function handleDirectBuild(tpl: InspirationTemplate) {
    if (isLaunching) return;
    const targetMode: SandboxMode = containerAvailable ? tpl.recommendedMode : 'browser';
    if (containerAvailable) {
      setPreferredSandboxMode(targetMode);
    }
    void onLaunchBuild(tpl.prompt, [], targetMode);
  }

  return (
    <div
      ref={canvasRef}
      data-testid="launchpad-view"
      onMouseMove={handleCanvasMouseMove}
      onMouseLeave={handleCanvasMouseLeave}
      className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Multi-Layer Atmospheric Background Canvas (pointer-events-none) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 top-12 overflow-hidden z-0"
      >
        {/* Subtle Architectural Micro-Dot & Hairline Grid */}
        <div className="absolute inset-0 launchpad-dot-grid" />

        {/* Soft Drifting Ambient Glow Orbs */}
        <div
          className="lp-orb-a absolute -top-24 left-[14%] w-[480px] h-[480px] rounded-full blur-[96px]"
          style={{ background: 'var(--lp-orb-1)' }}
        />
        <div
          className="lp-orb-b absolute top-[6%] right-[12%] w-[440px] h-[440px] rounded-full blur-[96px]"
          style={{ background: 'var(--lp-orb-2)' }}
        />
        <div
          className="lp-orb-c absolute top-[38%] left-[38%] w-[360px] h-[360px] rounded-full blur-[110px]"
          style={{ background: 'var(--lp-orb-3)' }}
        />

        {/* Smooth Mouse-Follow Ambient Field */}
        <div
          ref={mouseGlowRef}
          className="absolute top-0 left-0 w-[520px] h-[520px] rounded-full blur-[80px] opacity-0 transition-opacity duration-500 will-change-transform"
          style={{
            background: 'radial-gradient(circle, var(--lp-mouse-glow) 0%, transparent 70%)',
          }}
        />
      </div>

      {/* Foreground Centered Content */}
      <div className="relative z-10 px-5 sm:px-8 pt-7 sm:pt-10 pb-8 flex flex-col items-center">
        {/* Optional Subtle Pill when opening an existing empty project */}
        {emptyProject && onEnterIde && (
          <div
            data-testid="empty-project-banner"
            className="mb-5 inline-flex flex-wrap items-center gap-2.5 rounded-full border px-3.5 py-1.5 text-[12px] backdrop-blur-md"
            style={{
              backgroundColor: 'var(--lp-surface-glass)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
              boxShadow: 'var(--shadow-xs)',
            }}
          >
            <span>
              当前为空白工作区「
              <strong style={{ color: 'var(--text-primary)' }}>{emptyProject.name}</strong>」
            </span>
            <button
              type="button"
              data-testid="enter-ide-btn"
              onClick={onEnterIde}
              className="inline-flex items-center gap-1 font-medium cursor-pointer hover:underline"
              style={{ color: 'var(--focus-ring)' }}
            >
              <PanelLeftOpen className="w-3.5 h-3.5" />
              <span>进入工作台</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Interactive Orbital Prism Emblem */}
        <AtomOrbitEmblem size="lg" active={isLaunching} />

        {/* Hero Headline & Capability Micro-Badges */}
        <div className="mt-4 text-center max-w-2xl mx-auto">
          <h1
            className="text-[28px] sm:text-[36px] font-bold tracking-tight leading-[1.2]"
            style={{ color: 'var(--text-primary)' }}
          >
            把想法变成
            <span className="launchpad-hero-gradient">可上线的真实应用</span>
          </h1>
          <p
            className="mt-2.5 text-[13.5px] sm:text-[14.5px] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            描述你的想法或上传一张参考图，自动完成界面设计、功能逻辑、实拍配图与云端发布
          </p>

          {/* Concise Capability Micro-Badges */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {CAPABILITY_BADGES.map((item) => {
              const Icon = item.icon;
              return (
                <span
                  key={item.label}
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium backdrop-blur-sm"
                  style={{
                    backgroundColor: 'var(--lp-surface-glass)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Icon className="w-3 h-3 shrink-0" style={{ color: item.color }} />
                  <span>{item.label}</span>
                </span>
              );
            })}
          </div>
        </div>

        {/* Dual-Engine Sandbox Mode Selector */}
        <div
          data-testid="sandbox-mode-selector"
          className="w-full max-w-[740px] mx-auto mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
        >
          <button
            type="button"
            data-testid="sandbox-mode-browser"
            onClick={() => setPreferredSandboxMode('browser')}
            title="浏览器内即时运行 · 零服务器占用"
            className="rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer flex items-start gap-2.5 backdrop-blur-sm"
            style={{
              backgroundColor:
                activeSandboxMode === 'browser' ? 'var(--bg-surface)' : 'var(--lp-surface-glass)',
              borderColor:
                activeSandboxMode === 'browser' ? 'var(--focus-ring)' : 'var(--border-subtle)',
              boxShadow:
                activeSandboxMode === 'browser'
                  ? '0 0 0 1px var(--focus-ring), var(--shadow-xs)'
                  : 'none',
            }}
          >
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
              style={{
                backgroundColor:
                  activeSandboxMode === 'browser' ? 'var(--focus-soft)' : 'var(--bg-subtle)',
                color:
                  activeSandboxMode === 'browser' ? 'var(--focus-ring)' : 'var(--text-secondary)',
              }}
            >
              <Globe className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12.5px] font-semibold tracking-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  轻量网页
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  极速 · 免费
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                打开即用，适合品牌官网、作品集和交互原型，随时流畅体验
              </p>
            </div>
          </button>

          <button
            type="button"
            data-testid="sandbox-mode-container"
            disabled={!containerAvailable}
            onClick={() => containerAvailable && setPreferredSandboxMode('container')}
            title={
              containerAvailable
                ? `独立隔离环境 · ${sandboxLimits?.cpus ?? 1}C / ${sandboxLimits?.memoryMb ?? 512}MB · 空闲自动休眠省资源`
                : '当前环境未启用云端运行空间，部署至线上后可用'
            }
            className={`rounded-xl border px-3.5 py-2.5 text-left transition-all flex items-start gap-2.5 backdrop-blur-sm ${
              containerAvailable ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
            }`}
            style={{
              backgroundColor:
                activeSandboxMode === 'container' ? 'var(--bg-surface)' : 'var(--lp-surface-glass)',
              borderColor:
                activeSandboxMode === 'container'
                  ? 'var(--status-success)'
                  : 'var(--border-subtle)',
              boxShadow:
                activeSandboxMode === 'container'
                  ? '0 0 0 1px var(--status-success), var(--shadow-xs)'
                  : 'none',
            }}
          >
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
              style={{
                backgroundColor:
                  activeSandboxMode === 'container'
                    ? 'var(--status-success-bg)'
                    : 'var(--bg-subtle)',
                color:
                  activeSandboxMode === 'container'
                    ? 'var(--status-success)'
                    : 'var(--text-secondary)',
              }}
            >
              <Box className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12.5px] font-semibold tracking-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  全栈应用
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: containerAvailable
                      ? 'var(--status-success-bg)'
                      : 'var(--bg-subtle)',
                    color: containerAvailable ? 'var(--status-success)' : 'var(--text-muted)',
                  }}
                >
                  {containerAvailable ? '独立后端 · 数据库' : '云端环境可用'}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                {containerAvailable
                  ? '配备独立云端运行空间、后端接口与数据库，适合预约、记账、登录等完整业务'
                  : '部署至云端环境后可用，提供独立后端接口与数据库支持'}
              </p>
            </div>
          </button>
        </div>

        {/* Centered Elevated Floating Composer */}
        <div className="w-full mt-3.5">
          <FloatingComposer
            variant="launchpad"
            externalTextareaRef={textareaRef}
            isLaunching={isLaunching}
            input={input}
            onChangeInput={setInput}
            onSubmit={() => void handleSubmit()}
            onStopStreaming={() => {}}
            isStreaming={false}
            isExample={false}
            selectedElement={null}
            onClearSelectedElement={() => {}}
            systemConfig={systemConfig}
            reasoningEffort={reasoningEffort}
            onChangeReasoningEffort={setReasoningEffort}
            contextUsage={launchpadContextUsage}
            isCompacting={false}
            onCompactContext={() => {}}
            attachments={composerAttachments}
            pendingUploads={[]}
            uploadError={uploadError}
            onClearUploadError={() => setUploadError(null)}
            onAddImageFiles={handleAddImageFiles}
            onRemoveAttachment={handleRemoveAttachment}
            onPreviewImage={setLightboxImage}
          />
        </div>

        {/* Colorful Interactive Inspiration Templates Gallery */}
        <InspirationGallery
          isDark={isDark}
          disabled={isLaunching}
          onFillPrompt={handleFillPrompt}
          onDirectBuild={handleDirectBuild}
        />

        {/* Featured Showcase Examples & Recent User Projects */}
        <ProjectShowcaseSection
          projects={projects}
          isDark={isDark}
          onSelectProject={onSelectProject}
          onDeleteProject={onDeleteProject}
          onTogglePauseDeployment={onTogglePauseDeployment}
        />
      </div>

      {/* Lightbox for Staged Local Images */}
      {lightboxImage && (
        <div
          data-testid="image-lightbox"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-[88vw] max-h-[86vh] flex flex-col items-center gap-3"
          >
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              title="关闭预览 (ESC)"
              className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full bg-zinc-900/90 text-white border border-white/15 flex items-center justify-center hover:bg-zinc-800 cursor-pointer shadow-lg"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-w-[84vw] max-h-[78vh] rounded-2xl object-contain shadow-2xl bg-zinc-950/60"
            />
            <div className="inline-flex items-center gap-2 rounded-full bg-zinc-900/85 border border-white/10 px-3.5 py-1 text-[12px] text-zinc-200">
              <span className="truncate max-w-[320px]">{lightboxImage.name}</span>
              {lightboxImage.size !== undefined && (
                <>
                  <span className="text-zinc-500">·</span>
                  <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                    {formatFileSize(lightboxImage.size)}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
