import { Check, Copy, ExternalLink, Globe, Loader2, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';

interface PublishModalProps {
  open: boolean;
  projectName: string;
  currentVersion: number;
  deployment: {
    slug: string;
    versionNumber: number;
    publishedAt: string;
    updatedAt: string;
  } | null;
  publishing: boolean;
  onClose: () => void;
  onPublish: () => Promise<void>;
}

export function PublishModal({
  open,
  projectName,
  currentVersion,
  deployment,
  publishing,
  onClose,
  onPublish,
}: PublishModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const shareUrl = deployment ? `${window.location.origin}/share/${deployment.slug}` : '';
  const isOutdated = deployment ? currentVersion > deployment.versionNumber : false;

  async function handleCopy() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(9, 9, 11, 0.55)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {deployment ? '管理已发布应用' : '发布应用快照'}
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {projectName} · 工作区当前 v{currentVersion}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          className="rounded-xl border p-3.5 flex items-start gap-2.5 text-[12px]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldCheck
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{ color: 'var(--status-success)' }}
          />
          <div>
            <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
              冻结快照隔离保护
            </div>
            <p className="mt-0.5 leading-relaxed">
              发布后将冻结当前版本文件至独立公开页。后续你在工作区继续与 AI
              迭代或改动代码，不会影响已发布的线上页面，直到你主动点击 Update。
            </p>
          </div>
        </div>

        {deployment && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: 'var(--status-success)' }}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                已上线 · 冻结版本 v{deployment.versionNumber}
              </span>
              {isOutdated && (
                <span
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    color: 'var(--status-warning)',
                  }}
                >
                  工作区有新版本 v{currentVersion}
                </span>
              )}
            </div>

            <div
              className="flex items-center gap-1.5 rounded-lg border px-2.5 py-2"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span
                className="flex-1 font-mono text-[12px] truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {shareUrl}
              </span>
              <button
                onClick={() => void handleCopy()}
                className="h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {copied ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copied ? '已复制' : '复制'}
              </button>
              <a
                href={shareUrl}
                target="_blank"
                rel="noreferrer"
                className="h-7 w-7 rounded-md border flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
                title="新标签打开分享页"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            onClick={onClose}
            className="h-9 px-3.5 rounded-lg border text-[12.5px] font-medium cursor-pointer"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            关闭
          </button>
          <button
            onClick={() => void onPublish()}
            disabled={publishing}
            data-testid="confirm-publish-btn"
            className="h-9 px-4 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-bg)',
              color: 'var(--accent-fg)',
            }}
          >
            {publishing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {deployment
                ? isOutdated
                  ? `Update 至 v${currentVersion}`
                  : '重新同步线上快照'
                : `立即发布 v${currentVersion}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
