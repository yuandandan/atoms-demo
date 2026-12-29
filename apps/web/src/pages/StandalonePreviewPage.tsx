import { BRIDGE_PREFIX, type FileMap } from '@atoms-demo/shared';
import { SandpackPreview, SandpackProvider } from '@codesandbox/sandpack-react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAppDataBridge } from '../lib/db-bridge';
import { getOwnerToken } from '../lib/owner-token';
import {
  SANDPACK_BASE_OPTIONS,
  buildSandpackFiles,
  resolveSandpackConfig,
} from '../lib/sandpack-files';
import { trpc } from '../lib/trpc';

export function StandalonePreviewPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [files, setFiles] = useState<FileMap | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [bridgeReady, setBridgeReady] = useState(false);

  useAppDataBridge(projectId);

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
    if (!projectId) return;
    const ownerToken = getOwnerToken();
    trpc.project.get
      .query({ projectId, ownerToken })
      .then((res) => {
        setFiles(res.files);
        setName(res.name);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '无法加载预览');
      });
  }, [projectId]);

  const sandpackConfig = useMemo(() => {
    if (!files) return null;
    return resolveSandpackConfig(files);
  }, [files]);

  const sandpackFiles = useMemo(() => {
    if (!files || !projectId) return {};
    return buildSandpackFiles(files, projectId);
  }, [files, projectId]);

  if (error) {
    return (
      <div className="h-screen flex flex-col items-center justify-center p-6 bg-zinc-50 text-zinc-900">
        <p className="text-sm text-zinc-600">{error}</p>
        <Link to="/" className="mt-3 text-xs font-medium text-blue-600 underline">
          返回工作台
        </Link>
      </div>
    );
  }

  if (!files) {
    return (
      <div className="h-screen flex items-center justify-center gap-2 text-zinc-500 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>正在加载独立预览...</span>
      </div>
    );
  }

  return (
    <div
      className={`h-screen w-screen overflow-hidden relative bg-white ${bridgeReady ? 'atoms-preview-ready' : ''}`}
    >
      <SandpackProvider
        template={sandpackConfig?.template ?? 'react-ts'}
        files={sandpackFiles}
        customSetup={sandpackConfig?.customSetup}
        options={SANDPACK_BASE_OPTIONS}
      >
        <SandpackPreview
          showNavigator={false}
          showRefreshButton={false}
          showOpenInCodeSandbox={false}
          showSandpackErrorOverlay={false}
        />
      </SandpackProvider>

      <div className="fixed bottom-4 right-4 z-40">
        <Link
          to={`/project/${projectId}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white/95 backdrop-blur px-3 py-1.5 text-[11.5px] font-medium text-zinc-800 shadow-md hover:bg-zinc-50"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>返回 {name || '工作台'}</span>
        </Link>
      </div>
    </div>
  );
}
