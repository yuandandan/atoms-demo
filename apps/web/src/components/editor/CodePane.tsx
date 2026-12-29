import { type FileMap, PROTECTED_FILES, pickDefaultOpenFile } from '@atoms-demo/shared';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { oneDark } from '@codemirror/theme-one-dark';
import CodeMirror from '@uiw/react-codemirror';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Loader2,
  Lock,
  Save,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useWorkspaceStore } from '../../stores/workspace';

interface CodePaneProps {
  files: FileMap;
  saving: boolean;
  onChangeFile: (path: string, content: string) => void;
  onSaveVersion: () => Promise<void>;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const fullPath of paths.sort((a, b) => a.localeCompare(b))) {
    const parts = fullPath.split('/');
    let level = root;
    let accum = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      accum = accum ? `${accum}/${part}` : part;
      const isDir = i < parts.length - 1;
      let existing = level.find((n) => n.name === part && n.isDir === isDir);
      if (!existing) {
        existing = { name: part, path: accum, isDir, children: [] };
        level.push(existing);
      }
      level = existing.children;
    }
  }

  function sortNodes(nodes: TreeNode[]): TreeNode[] {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.isDir) sortNodes(n.children);
    }
    return nodes;
  }

  return sortNodes(root);
}

function getLanguageExtension(filePath: string) {
  if (filePath.endsWith('.tsx')) return javascript({ jsx: true, typescript: true });
  if (filePath.endsWith('.ts') || filePath.endsWith('.mts'))
    return javascript({ typescript: true });
  if (filePath.endsWith('.jsx')) return javascript({ jsx: true });
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')) {
    return javascript();
  }
  if (filePath.endsWith('.css')) return css();
  if (filePath.endsWith('.html') || filePath.endsWith('.vue') || filePath.endsWith('.svelte')) {
    return html();
  }
  if (filePath.endsWith('.json')) return json();
  return [];
}

function FileTreeItem({
  node,
  depth,
  selectedFile,
  dirtyFiles,
  collapsedDirs,
  onToggleDir,
  onSelectFile,
}: {
  node: TreeNode;
  depth: number;
  selectedFile: string;
  dirtyFiles: Set<string>;
  collapsedDirs: Set<string>;
  onToggleDir: (path: string) => void;
  onSelectFile: (path: string) => void;
}) {
  const isCollapsed = collapsedDirs.has(node.path);
  const isProtected = PROTECTED_FILES.has(node.path);
  const isDirty = dirtyFiles.has(node.path);
  const isSelected = !node.isDir && selectedFile === node.path;

  if (node.isDir) {
    return (
      <div>
        <button
          onClick={() => onToggleDir(node.path)}
          className="w-full flex items-center gap-1.5 py-1.5 pr-2 rounded-md text-[12px] transition-colors cursor-pointer"
          style={{
            paddingLeft: `${8 + depth * 12}px`,
            color: 'var(--text-secondary)',
          }}
        >
          {isCollapsed ? (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          )}
          {isCollapsed ? (
            <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          ) : (
            <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
          )}
          <span className="truncate font-medium">{node.name}</span>
        </button>
        {!isCollapsed && (
          <div>
            {node.children.map((child) => (
              <FileTreeItem
                key={child.path}
                node={child}
                depth={depth + 1}
                selectedFile={selectedFile}
                dirtyFiles={dirtyFiles}
                collapsedDirs={collapsedDirs}
                onToggleDir={onToggleDir}
                onSelectFile={onSelectFile}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      onClick={() => onSelectFile(node.path)}
      className="w-full flex items-center justify-between gap-1.5 py-1.5 pr-2.5 rounded-md text-[12px] font-mono transition-colors cursor-pointer"
      style={{
        paddingLeft: `${22 + depth * 12}px`,
        backgroundColor: isSelected ? 'var(--bg-subtle)' : 'transparent',
        color: isSelected ? 'var(--text-primary)' : 'var(--text-secondary)',
        fontWeight: isSelected ? 600 : 400,
      }}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {isProtected ? (
          <Lock className="w-3 h-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
        ) : (
          <FileCode2
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: isSelected ? 'var(--focus-ring)' : 'var(--text-muted)' }}
          />
        )}
        <span className="truncate">{node.name}</span>
      </div>
      {isDirty && (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: 'var(--status-warning)' }}
          title="未保存改动"
        />
      )}
    </button>
  );
}

export function CodePane({ files, saving, onChangeFile, onSaveVersion }: CodePaneProps) {
  const { selectedFile, setSelectedFile, dirtyFiles, theme, previewingVersion } =
    useWorkspaceStore();
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());

  const tree = useMemo(() => buildFileTree(Object.keys(files)), [files]);
  const activePath = files[selectedFile] !== undefined ? selectedFile : pickDefaultOpenFile(files);

  const activeContent = activePath ? (files[activePath] ?? '') : '';
  const isProtected = PROTECTED_FILES.has(activePath);
  const isReadOnly = isProtected || previewingVersion !== null;
  const hasDirtyChanges = dirtyFiles.size > 0;

  function toggleDir(dirPath: string) {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }

  return (
    <div
      className="h-full flex min-w-0"
      style={{ backgroundColor: 'var(--bg-surface)' }}
      data-testid="code-pane"
    >
      {/* Left File Explorer */}
      <aside
        className="w-56 shrink-0 border-r flex flex-col min-h-0"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="h-10 px-3 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
            文件目录
          </span>
          <span
            className="text-[11px] font-mono tabular-nums"
            style={{ color: 'var(--text-muted)' }}
          >
            {Object.keys(files).length}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {tree.map((node) => (
            <FileTreeItem
              key={node.path}
              node={node}
              depth={0}
              selectedFile={activePath}
              dirtyFiles={dirtyFiles}
              collapsedDirs={collapsedDirs}
              onToggleDir={toggleDir}
              onSelectFile={setSelectedFile}
            />
          ))}
        </div>
      </aside>

      {/* Right CodeMirror Editor */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <div
          className="h-10 shrink-0 border-b px-3.5 flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="font-mono text-[12px] font-medium truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {activePath}
            </span>
            {isProtected && (
              <span
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                <Lock className="w-2.5 h-2.5" />
                系统文件（只读）
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasDirtyChanges && previewingVersion === null && (
              <span className="text-[11.5px]" style={{ color: 'var(--status-warning)' }}>
                预览已同步 · {dirtyFiles.size} 个文件待保存
              </span>
            )}
            <button
              onClick={() => void onSaveVersion()}
              disabled={!hasDirtyChanges || saving || previewingVersion !== null}
              data-testid="save-version-btn"
              className="h-7 px-2.5 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-opacity disabled:opacity-40 cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-bg)',
                color: 'var(--accent-fg)',
              }}
            >
              {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
              <span>保存为新版本</span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto" style={{ backgroundColor: 'var(--bg-code)' }}>
          {activePath && (
            <CodeMirror
              value={activeContent}
              height="100%"
              readOnly={isReadOnly}
              theme={theme === 'dark' ? oneDark : 'light'}
              extensions={[getLanguageExtension(activePath)]}
              basicSetup={{
                lineNumbers: true,
                highlightActiveLineGutter: true,
                foldGutter: true,
                autocompletion: true,
              }}
              onChange={(val) => {
                if (!isReadOnly) {
                  onChangeFile(activePath, val);
                }
              }}
              style={{ fontSize: '12.5px', height: '100%' }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
