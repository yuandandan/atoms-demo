import {
  ArrowUpRight,
  Box,
  Clock,
  Coffee,
  Database,
  FolderKanban,
  Globe,
  KanbanSquare,
  MessageSquare,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ProjectListItem } from '../layout/TopToolbar';

interface ProjectShowcaseSectionProps {
  projects: ProjectListItem[];
  isDark: boolean;
  onSelectProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return '刚刚';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '刚刚';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function ExampleMiniCover({ projectId, isDark }: { projectId: string; isDark: boolean }) {
  const isCoffee = projectId.includes('coffee');
  if (isCoffee) {
    return (
      <div
        className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(217,119,6,0.28), rgba(120,53,15,0.42))'
            : 'linear-gradient(135deg, #fef3c7, #fde68a)',
          borderColor: isDark ? 'rgba(245,158,11,0.3)' : 'rgba(217,119,6,0.22)',
          color: isDark ? '#fbbf24' : '#b45309',
        }}
      >
        <Coffee className="w-5 h-5" />
      </div>
    );
  }
  return (
    <div
      className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border"
      style={{
        background: isDark
          ? 'linear-gradient(135deg, rgba(99,102,241,0.28), rgba(14,165,233,0.25))'
          : 'linear-gradient(135deg, #e0e7ff, #bae6fd)',
        borderColor: isDark ? 'rgba(129,140,248,0.32)' : 'rgba(79,70,229,0.22)',
        color: isDark ? '#818cf8' : '#4338ca',
      }}
    >
      <KanbanSquare className="w-5 h-5" />
    </div>
  );
}

export function ProjectShowcaseSection({
  projects,
  isDark,
  onSelectProject,
  onDeleteProject,
}: ProjectShowcaseSectionProps) {
  const exampleProjects = projects.filter((p) => p.isExample);
  const myProjects = projects.filter((p) => !p.isExample);

  if (exampleProjects.length === 0 && myProjects.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="launchpad-showcase-section"
      className="w-full max-w-[1040px] mx-auto mt-10 pb-14 space-y-8"
    >
      {/* Featured Full-Stack Examples */}
      {exampleProjects.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-3.5 px-0.5">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4" style={{ color: 'var(--focus-ring)' }} />
              <h2
                className="text-[13.5px] font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                精选成品案例
              </h2>
              <span
                className="text-[11.5px] hidden sm:inline"
                style={{ color: 'var(--text-muted)' }}
              >
                · 开箱即用，含真实云端数据与完整页面
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {exampleProjects.map((project) => {
              const isCoffee = project.id.includes('coffee');
              const accent = isCoffee
                ? isDark
                  ? '#fbbf24'
                  : '#d97706'
                : isDark
                  ? '#818cf8'
                  : '#4f46e5';
              return (
                <button
                  key={project.id}
                  type="button"
                  data-testid={`showcase-example-${project.id}`}
                  onClick={() => onSelectProject(project.id)}
                  className="group rounded-2xl border p-4 text-left flex items-start gap-3.5 transition-all duration-200 cursor-pointer hover:-translate-y-0.5"
                  style={{
                    backgroundColor: 'var(--lp-card-bg)',
                    borderColor: 'var(--border-subtle)',
                    boxShadow: 'var(--shadow-xs)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = `${accent}66`;
                    e.currentTarget.style.boxShadow = 'var(--lp-card-hover-shadow)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = 'var(--border-subtle)';
                    e.currentTarget.style.boxShadow = 'var(--shadow-xs)';
                  }}
                >
                  <ExampleMiniCover projectId={project.id} isDark={isDark} />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3
                            className="text-[14px] font-semibold truncate tracking-tight"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {project.name}
                          </h3>
                          <span
                            className="shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            v{project.currentVersion}
                          </span>
                        </div>
                        <p
                          className="mt-1 text-[12px] leading-relaxed line-clamp-1"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {project.description || '内置真实云端数据库与多文件全栈示例'}
                        </p>
                      </div>
                      <span
                        className="shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor: isDark ? `${accent}24` : `${accent}14`,
                          color: accent,
                        }}
                      >
                        <span>在线体验</span>
                        <ArrowUpRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                      </span>
                    </div>

                    <div
                      className="mt-2.5 flex items-center gap-3 text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Database className="w-3 h-3" style={{ color: accent }} />
                        {project.recordCount} 条云端记录
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span>修改会自动复制为你的专属项目</span>
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* User's Recent Projects */}
      {myProjects.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-3.5 px-0.5">
            <div className="flex items-center gap-2">
              <FolderKanban className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
              <h2
                className="text-[13.5px] font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                最近项目
              </h2>
              <span
                className="rounded-full px-2 py-0.5 font-mono text-[10.5px] tabular-nums"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                {myProjects.length}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {myProjects.slice(0, 6).map((project) => (
              <article
                key={project.id}
                data-testid={`recent-project-card-${project.id}`}
                className="group relative rounded-xl border transition-all duration-200 flex flex-col hover:-translate-y-0.5"
                style={{
                  backgroundColor: 'var(--lp-card-bg)',
                  borderColor: 'var(--border-subtle)',
                  boxShadow: 'var(--shadow-xs)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectProject(project.id)}
                  className="w-full p-3.5 text-left flex-1 flex flex-col justify-between gap-2.5 cursor-pointer focus:outline-none focus-visible:ring-2 rounded-xl"
                >
                  <div className="pr-7 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="text-[13px] font-semibold truncate"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {project.name}
                      </span>
                      <span
                        className="shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        v{project.currentVersion}
                      </span>
                      {project.sandboxMode === 'container' && (
                        <span
                          className="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded"
                          title="独立全栈运行空间"
                          style={{
                            backgroundColor: 'var(--status-success-bg)',
                            color: 'var(--status-success)',
                          }}
                        >
                          <Box className="w-2.5 h-2.5" />
                          全栈
                        </span>
                      )}
                    </div>
                    {project.deployment && (
                      <div
                        className="mt-1 inline-flex items-center gap-1 text-[10.5px]"
                        title={
                          project.deployment.deployMode === 'container'
                            ? `/app/${project.deployment.slug}/`
                            : `/share/${project.deployment.slug}`
                        }
                        style={{
                          color:
                            project.deployment.status === 'paused'
                              ? 'var(--status-warning)'
                              : 'var(--status-success)',
                        }}
                      >
                        <Globe className="w-2.5 h-2.5" />
                        <span>
                          {project.deployment.status === 'paused' ? '已暂停访问' : '已上线'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 text-[11px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <div className="flex items-center gap-2.5 font-mono tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" />
                        {project.messageCount}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Database className="w-3 h-3" />
                        {project.recordCount}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {formatRelativeTime(project.updatedAt)}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid={`delete-recent-project-${project.id}`}
                  onClick={() => void onDeleteProject(project.id)}
                  title="删除项目"
                  className="absolute top-2.5 right-2.5 p-1.5 rounded-lg opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity hover:bg-red-500/10 cursor-pointer"
                  style={{ color: 'var(--status-danger)' }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
