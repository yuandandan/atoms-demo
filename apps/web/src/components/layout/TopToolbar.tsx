import type { DeployMode, DeploymentStatus, SandboxMode } from '@atoms-demo/shared';
import {
  Box,
  Check,
  ChevronDown,
  Code2,
  Database,
  Eye,
  FolderPlus,
  Globe,
  History,
  Moon,
  Pencil,
  RotateCcw,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type WorkspaceTab, useWorkspaceStore } from '../../stores/workspace';
import { SandboxPoolPopover } from '../sandbox/SandboxPoolPopover';

export interface ProjectListItem {
  id: string;
  name: string;
  description: string;
  sandboxMode: SandboxMode;
  currentVersion: number;
  isExample: boolean;
  recordCount: number;
  messageCount: number;
  createdAt?: string;
  updatedAt?: string;
  deployment: {
    slug: string;
    versionNumber: number;
    status: DeploymentStatus;
    deployMode: DeployMode;
    updatedAt: string;
  } | null;
}

export interface VersionSummary {
  id: string;
  versionNumber: number;
  title: string;
  changedFiles: string[];
  createdAt: string;
}

interface TopToolbarProps {
  mode?: 'launchpad' | 'workspace';
  projects: ProjectListItem[];
  currentProject: {
    id: string;
    name: string;
    sandboxMode: SandboxMode;
    currentVersion: number;
    isExample: boolean;
    deployment: {
      slug: string;
      versionNumber: number;
      status?: DeploymentStatus;
      deployMode?: DeployMode;
    } | null;
  } | null;
  versions: VersionSummary[];
  totalDbRecords: number;
  onGoHome: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: () => void;
  onRenameProject: (projectId: string, name: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onPreviewVersion: (versionNumber: number | null) => void;
  onRollbackVersion: (versionNumber: number) => Promise<void>;
  onOpenPublish: () => void;
  onPoolMutated?: () => void;
}

function AtomsBrandLogo() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
    >
      <rect x="2" y="2" width="20" height="20" rx="6" fill="var(--accent-bg)" />
      <path
        d="M12 6.5L17 16.5H14.5L13.3 14H10.7L9.5 16.5H7L12 6.5ZM11.5 12H12.5L12 10.6L11.5 12Z"
        fill="var(--accent-fg)"
      />
      <circle cx="17.2" cy="7.2" r="1.4" fill="var(--focus-ring)" />
    </svg>
  );
}

export function TopToolbar({
  mode = 'workspace',
  projects,
  currentProject,
  versions,
  totalDbRecords,
  onGoHome,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onPreviewVersion,
  onRollbackVersion,
  onOpenPublish,
  onPoolMutated,
}: TopToolbarProps) {
  const { activeTab, setActiveTab, theme, toggleTheme, previewingVersion, systemConfig } =
    useWorkspaceStore();
  const isLaunchpad = mode === 'launchpad';
  const isContainerProject = currentProject?.sandboxMode === 'container';

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const projectMenuRef = useRef<HTMLDivElement>(null);
  const versionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) {
        setProjectMenuOpen(false);
        setRenamingId(null);
      }
      if (versionMenuRef.current && !versionMenuRef.current.contains(e.target as Node)) {
        setVersionMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const myProjects = projects.filter((p) => !p.isExample);
  const exampleProjects = projects.filter((p) => p.isExample);

  const tabs: Array<{
    key: WorkspaceTab;
    label: string;
    icon: typeof Eye;
    badge?: number;
  }> = [
    { key: 'preview', label: '预览', icon: Eye },
    { key: 'code', label: '代码', icon: Code2 },
    { key: 'database', label: '数据', icon: Database, badge: totalDbRecords },
    ...(isContainerProject ? [{ key: 'terminal' as const, label: '日志', icon: Terminal }] : []),
  ];

  async function submitRename(projectId: string) {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    await onRenameProject(projectId, trimmed);
    setRenamingId(null);
  }

  const isPublished = Boolean(currentProject?.deployment);
  const isDeploymentPaused = currentProject?.deployment?.status === 'paused';
  const hasUnpublishedChanges =
    isPublished &&
    currentProject &&
    currentProject.deployment &&
    currentProject.currentVersion > currentProject.deployment.versionNumber;
  const featuredExample =
    exampleProjects.find((p) => p.id === 'example-coffee-booking') ?? exampleProjects[0] ?? null;

  return (
    <header
      data-testid="top-toolbar"
      data-mode={mode}
      className="h-12 shrink-0 border-b px-3.5 flex items-center justify-between gap-3 select-none z-30 backdrop-blur-md"
      style={{
        backgroundColor: isLaunchpad ? 'var(--lp-surface-glass)' : 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left: Brand Logo (Returns to Launchpad) + Project Switcher */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onGoHome}
          data-testid="brand-home-btn"
          title="返回 Atoms 首页"
          className="flex items-center gap-2 pr-1 rounded-lg py-1 transition-opacity hover:opacity-85 cursor-pointer"
        >
          <AtomsBrandLogo />
          <span
            className="text-[13px] font-semibold tracking-tight hidden sm:inline"
            style={{ color: 'var(--text-primary)' }}
          >
            Atoms
          </span>
        </button>

        <span style={{ color: 'var(--border-strong)' }} className="text-sm font-light">
          /
        </span>

        {/* Project Dropdown */}
        <div ref={projectMenuRef} className="relative">
          <button
            onClick={() => setProjectMenuOpen((v) => !v)}
            data-testid="project-switcher"
            className="h-8 max-w-[230px] px-2.5 rounded-lg border flex items-center gap-2 text-[13px] font-medium transition-colors cursor-pointer"
            style={{
              backgroundColor: projectMenuOpen ? 'var(--bg-hover)' : 'transparent',
              borderColor: projectMenuOpen ? 'var(--border-strong)' : 'transparent',
              color: 'var(--text-primary)',
            }}
          >
            <span className="truncate">
              {currentProject?.name || (isLaunchpad ? '我的项目' : '加载中...')}
            </span>
            {currentProject?.isExample && (
              <span
                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                示例
              </span>
            )}
            <ChevronDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          </button>

          {projectMenuOpen && (
            <div
              className="absolute left-0 mt-1.5 w-80 rounded-xl border p-1.5 z-50"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                boxShadow: 'var(--shadow-md)',
              }}
            >
              <button
                onClick={() => {
                  setProjectMenuOpen(false);
                  onCreateProject();
                }}
                data-testid="create-project-btn"
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer hover:opacity-90"
                style={{
                  color: 'var(--text-primary)',
                  backgroundColor: 'var(--bg-subtle)',
                }}
              >
                <FolderPlus className="w-4 h-4" style={{ color: 'var(--focus-ring)' }} />
                <span>新建应用项目</span>
              </button>

              {myProjects.length > 0 && (
                <div className="mt-2">
                  <div
                    className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    我的工作区 ({myProjects.length})
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {myProjects.map((p) => {
                      const active = p.id === currentProject?.id;
                      const isEditing = renamingId === p.id;
                      return (
                        <div
                          key={p.id}
                          className="group flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-subtle)' : 'transparent',
                          }}
                        >
                          {isEditing ? (
                            <div className="flex items-center gap-1 flex-1 min-w-0">
                              <input
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void submitRename(p.id);
                                  if (e.key === 'Escape') setRenamingId(null);
                                }}
                                autoFocus
                                className="flex-1 min-w-0 rounded border px-1.5 py-0.5 text-xs focus:outline-none"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  borderColor: 'var(--focus-ring)',
                                  color: 'var(--text-primary)',
                                }}
                              />
                              <button
                                onClick={() => void submitRename(p.id)}
                                className="p-1 rounded hover:opacity-80 cursor-pointer"
                                style={{ color: 'var(--status-success)' }}
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setRenamingId(null)}
                                className="p-1 rounded hover:opacity-80 cursor-pointer"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                onClick={() => {
                                  onSelectProject(p.id);
                                  setProjectMenuOpen(false);
                                }}
                                className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                              >
                                <span
                                  className="text-[13px] truncate font-medium"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  {p.name}
                                </span>
                                {p.sandboxMode === 'container' && (
                                  <span
                                    className="shrink-0 rounded px-1 py-px text-[9.5px] font-medium"
                                    style={{
                                      backgroundColor: 'var(--status-success-bg)',
                                      color: 'var(--status-success)',
                                    }}
                                  >
                                    全栈
                                  </span>
                                )}
                                <span
                                  className="font-mono text-[11px] tabular-nums shrink-0"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  v{p.currentVersion}
                                </span>
                              </button>
                              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRenamingId(p.id);
                                    setRenameDraft(p.name);
                                  }}
                                  title="重命名"
                                  className="p-1 rounded hover:bg-black/5 cursor-pointer"
                                  style={{ color: 'var(--text-muted)' }}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onDeleteProject(p.id);
                                  }}
                                  title="删除项目"
                                  className="p-1 rounded hover:bg-red-500/10 cursor-pointer"
                                  style={{ color: 'var(--status-danger)' }}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mt-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <div
                  className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider flex items-center gap-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Sparkles className="w-3 h-3" />
                  内置示例项目
                </div>
                <div className="space-y-0.5">
                  {exampleProjects.map((p) => {
                    const active = p.id === currentProject?.id;
                    return (
                      <button
                        key={p.id}
                        onClick={() => {
                          onSelectProject(p.id);
                          setProjectMenuOpen(false);
                        }}
                        className="w-full text-left rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--bg-subtle)' : 'transparent',
                        }}
                      >
                        <div className="min-w-0">
                          <div
                            className="text-[13px] font-medium truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {p.name}
                          </div>
                          <div
                            className="text-[11px] truncate mt-0.5"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {p.recordCount} 条云端初始数据
                          </div>
                        </div>
                        {active && (
                          <Check
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--focus-ring)' }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Engine Mode Badge in Workspace IDE mode */}
        {!isLaunchpad && currentProject && (
          <span
            data-testid="workspace-engine-badge"
            title={
              isContainerProject
                ? '独立云端运行环境 · 配备后端接口与独立数据库'
                : '浏览器内即时运行 · 零服务器占用'
            }
            className="hidden lg:inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium shrink-0"
            style={{
              backgroundColor: isContainerProject ? 'var(--status-success-bg)' : 'var(--bg-subtle)',
              borderColor: isContainerProject
                ? 'var(--status-success-border)'
                : 'var(--border-subtle)',
              color: isContainerProject ? 'var(--status-success)' : 'var(--text-secondary)',
            }}
          >
            {isContainerProject ? (
              <>
                <Box className="w-3 h-3 shrink-0" />
                <span>全栈空间</span>
              </>
            ) : (
              <>
                <Globe className="w-3 h-3 shrink-0" />
                <span>轻量网页</span>
              </>
            )}
          </span>
        )}
      </div>

      {/* Center: Segmented View Control (Workspace IDE mode only) */}
      {!isLaunchpad && (
        <nav
          aria-label="Workspace view"
          className="flex items-center p-0.5 rounded-lg border"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                data-testid={`tab-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                className="h-7 px-3 rounded-[6px] flex items-center gap-1.5 text-[12px] font-medium transition-all cursor-pointer"
                style={{
                  backgroundColor: isActive ? 'var(--bg-surface)' : 'transparent',
                  color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: isActive ? 'var(--shadow-xs)' : 'none',
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span
                    className="ml-0.5 rounded-full px-1.5 py-px text-[10px] font-mono tabular-nums"
                    style={{
                      backgroundColor: isActive ? 'var(--bg-subtle)' : 'var(--bg-surface)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}

      {/* Right Controls */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Cloud Space & Published Apps Popover (scoped strictly to current user) */}
        {(systemConfig?.containerSandboxAvailable ||
          myProjects.some((p) => Boolean(p.deployment))) && (
          <SandboxPoolPopover
            currentProjectId={currentProject?.id}
            onSelectProject={onSelectProject}
            onPoolMutated={onPoolMutated}
          />
        )}

        {/* Launchpad Mode Quick Example Action */}
        {isLaunchpad && featuredExample && (
          <button
            type="button"
            data-testid="launchpad-open-example-btn"
            onClick={() => onSelectProject(featuredExample.id)}
            className="h-8 px-3 rounded-lg border inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--focus-ring)' }} />
            <span>打开示例</span>
          </button>
        )}

        {/* History Version Dropdown (Workspace IDE mode only) */}
        {!isLaunchpad && (
          <div ref={versionMenuRef} className="relative">
            <button
              onClick={() => setVersionMenuOpen((v) => !v)}
              data-testid="version-dropdown"
              className="h-8 px-2.5 rounded-lg border flex items-center gap-1.5 text-[12px] font-mono tabular-nums transition-colors cursor-pointer"
              style={{
                backgroundColor:
                  previewingVersion !== null ? 'var(--status-warning-bg)' : 'var(--bg-surface)',
                borderColor:
                  previewingVersion !== null
                    ? 'var(--status-warning-border)'
                    : 'var(--border-subtle)',
                color:
                  previewingVersion !== null ? 'var(--status-warning)' : 'var(--text-secondary)',
              }}
            >
              <History className="w-3.5 h-3.5" />
              <span>v{previewingVersion ?? currentProject?.currentVersion ?? 1}</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {versionMenuOpen && (
              <div
                className="absolute right-0 mt-1.5 w-80 rounded-xl border p-1.5 z-50"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  boxShadow: 'var(--shadow-md)',
                }}
              >
                <div
                  className="px-2.5 py-1.5 flex items-center justify-between border-b mb-1"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    历史版本
                  </span>
                  <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                    共 {versions.length} 个版本
                  </span>
                </div>

                <div className="max-h-72 overflow-y-auto space-y-1">
                  {versions.map((v) => {
                    const isLatest = v.versionNumber === currentProject?.currentVersion;
                    const isPreviewing = previewingVersion === v.versionNumber;
                    return (
                      <div
                        key={v.id}
                        className="rounded-lg p-2 border transition-colors"
                        style={{
                          backgroundColor: isPreviewing
                            ? 'var(--status-warning-bg)'
                            : isLatest && previewingVersion === null
                              ? 'var(--bg-subtle)'
                              : 'transparent',
                          borderColor: isPreviewing
                            ? 'var(--status-warning-border)'
                            : 'transparent',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded tabular-nums"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                                border: '1px solid var(--border-subtle)',
                              }}
                            >
                              v{v.versionNumber}
                            </span>
                            <span
                              className="text-xs font-medium truncate"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {v.title}
                            </span>
                          </div>
                          {isLatest && (
                            <span
                              className="text-[10px] font-medium shrink-0"
                              style={{ color: 'var(--status-success)' }}
                            >
                              最新
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center justify-between">
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            {v.changedFiles.length} 个文件
                          </span>
                          <div className="flex items-center gap-1">
                            {isLatest ? (
                              previewingVersion !== null && (
                                <button
                                  onClick={() => {
                                    onPreviewVersion(null);
                                    setVersionMenuOpen(false);
                                  }}
                                  className="px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer"
                                  style={{
                                    backgroundColor: 'var(--accent-bg)',
                                    color: 'var(--accent-fg)',
                                  }}
                                >
                                  返回最新
                                </button>
                              )
                            ) : (
                              <>
                                <button
                                  onClick={() => {
                                    onPreviewVersion(v.versionNumber);
                                    setVersionMenuOpen(false);
                                  }}
                                  className="px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  预览
                                </button>
                                <button
                                  onClick={() => {
                                    setVersionMenuOpen(false);
                                    void onRollbackVersion(v.versionNumber);
                                  }}
                                  className="px-2 py-0.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                  style={{
                                    backgroundColor: 'var(--accent-bg)',
                                    color: 'var(--accent-fg)',
                                  }}
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                  回滚
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Theme Switch */}
        <button
          onClick={toggleTheme}
          data-testid="theme-toggle"
          title={theme === 'light' ? '切换深色主题' : '切换浅色主题'}
          className="h-8 w-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>

        {/* Publish Button (Workspace IDE mode only) */}
        {!isLaunchpad && (
          <button
            onClick={onOpenPublish}
            data-testid="publish-btn"
            className="h-8 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-medium transition-opacity hover:opacity-90 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-bg)',
              color: 'var(--accent-fg)',
            }}
          >
            {isPublished ? (
              <>
                <span
                  className="w-2 h-2 rounded-full"
                  style={{
                    backgroundColor: isDeploymentPaused
                      ? '#f59e0b'
                      : hasUnpublishedChanges
                        ? '#fbbf24'
                        : '#10b981',
                  }}
                />
                <span>
                  {isDeploymentPaused ? '已暂停' : hasUnpublishedChanges ? '更新线上' : '已发布'}
                </span>
              </>
            ) : (
              <>
                <Globe className="w-3.5 h-3.5" />
                <span>发布</span>
              </>
            )}
          </button>
        )}
      </div>
    </header>
  );
}
