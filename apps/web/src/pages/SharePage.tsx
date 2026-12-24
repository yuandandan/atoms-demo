import { BRIDGE_PREFIX, type FileMap } from '@atoms-demo/shared';
import { SandpackPreview, SandpackProvider } from '@codesandbox/sandpack-react';
import { ArrowUpRight, GitFork, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAppDataBridge } from '../lib/db-bridge';
import { getOwnerToken } from '../lib/owner-token';
import {
  SANDPACK_BASE_OPTIONS,
  SANDPACK_CUSTOM_SETUP,
  buildSandpackFiles,
} from '../lib/sandpack-files';
import { trpc } from '../lib/trpc';

interface SharedDeployment {
  slug: string;
  projectId: string;
  projectName: string;
  versionNumber: number;
  files: FileMap;
}

export function SharePage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [data, setData] = useState<SharedDeployment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forking, setForking] = useState(false);
  const [bridgeReady, setBridgeReady] = useState(false);

  useAppDataBridge(data?.projectId);

  useEffect(() => {
    function onMsg(e: MessageEvent) {
      if (e.data?.prefix === BRIDGE_PREFIX && e.data?.type === 'BRIDGE_READY') {
        setBridgeReady(true);
      }
    }
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    trpc.deployment.getBySlug
      .query({ slug })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '未找到该分享应用');
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const sandpackFiles = useMemo(() => {
    if (!data) return {};
    return buildSandpackFiles(data.files, data.projectId);
  }, [data]);

  async function handleFork() {
    if (!slug) return;
    setForking(true);
    try {
      const ownerToken = getOwnerToken();
      const res = await trpc.deployment.forkFromShare.mutate({ slug, ownerToken });
      navigate(`/project/${res.projectId}`);
    } finally {
      setForking(false);
    }
  }

  if (error) {
    return (
      <div className="h-screen flex flex-col items-center justify-center p-6 bg-zinc-50 text-zinc-900">
        <div className="max-w-sm w-full rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-base font-semibold">无法打开该分享链接</h1>
          <p className="mt-2 text-xs text-zinc-500">{error}</p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
          >
            返回 Atoms-Demo 工作台
          </Link>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="h-screen flex items-center justify-center gap-2.5 bg-white text-zinc-500 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>正在加载已发布应用快照...</span>
      </div>
    );
  }

  return (
    <div
      className={`h-screen w-screen overflow-hidden relative bg-white ${bridgeReady ? 'atoms-preview-ready' : ''}`}
      data-testid="share-page"
    >
      <SandpackProvider
        template="react-ts"
        files={sandpackFiles}
        customSetup={SANDPACK_CUSTOM_SETUP}
        options={SANDPACK_BASE_OPTIONS}
      >
        <SandpackPreview
          showNavigator={false}
          showRefreshButton={false}
          showOpenInCodeSandbox={false}
          showSandpackErrorOverlay={false}
        />
      </SandpackProvider>

      {/* Restrained Floating Badge */}
      <div className="fixed bottom-4 right-4 z-40">
        <div className="flex items-center gap-1.5 rounded-full border border-zinc-200/90 bg-white/95 backdrop-blur px-2.5 py-1.5 shadow-md text-[11.5px] text-zinc-700">
          <span className="inline-flex items-center gap-1.5 pl-1 pr-1.5 font-medium text-zinc-900">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Built with Atoms-Demo
            <span className="font-mono text-[10.5px] text-zinc-400">v{data.versionNumber}</span>
          </span>

          <button
            onClick={() => void handleFork()}
            disabled={forking}
            data-testid="share-fork-btn"
            className="inline-flex items-center gap-1 rounded-full bg-zinc-900 text-white px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <GitFork className="w-3 h-3" />
            <span>{forking ? 'Forking...' : 'Fork'}</span>
          </button>

          <Link
            to="/"
            className="inline-flex items-center gap-0.5 rounded-full border border-zinc-200 px-2 py-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 transition-colors"
          >
            工作台
            <ArrowUpRight className="w-3 h-3" />
          </Link>
        </div>
      </div>
    </div>
  );
}
