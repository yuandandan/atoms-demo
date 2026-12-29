import {
  type FileMap,
  PROTECTED_FILES,
  type ToolStepDetail,
  UNDELETABLE_FILES,
  VFS_LIMITS,
  normalizeVfsPath,
} from '@atoms-demo/shared';
import { tool } from 'ai';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { SandboxExecResult } from '../sandbox/index.js';
import { searchStockImages } from '../services/image-search.js';

const PROVIDER_DISPLAY_NAME: Record<'unsplash' | 'pexels' | 'wikimedia', string> = {
  unsplash: 'Unsplash',
  pexels: 'Pexels',
  wikimedia: 'Wikimedia',
};

const MAX_CODE_PREVIEW_CHARS = 8000;
const MAX_DIFF_SEGMENT_CHARS = 4000;

function truncatePreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n... (已截断，共 ${text.length} 字符)`;
}

export interface VfsToolCallbacks {
  onToolStart: (info: {
    toolCallId: string;
    name: string;
    label: string;
    argsSummary: string;
    filePath?: string;
    detail?: ToolStepDetail;
  }) => void;
  onToolEnd: (info: {
    toolCallId: string;
    name: string;
    ok: boolean;
    summary: string;
    filePath?: string;
    durationMs: number;
    detail?: ToolStepDetail;
  }) => void;
  onFileUpsert: (path: string, content: string) => void | Promise<void>;
  onFileDelete: (path: string) => void | Promise<void>;
  execCommand?: (command: string) => Promise<SandboxExecResult>;
}

export interface VfsWorkspace {
  files: FileMap;
  changedFiles: Set<string>;
}

export function createVfsTools(workspace: VfsWorkspace, callbacks: VfsToolCallbacks) {
  const listFiles = tool({
    description:
      'List all files currently in the project virtual filesystem with their line counts.',
    parameters: z.object({}),
    execute: async () => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      callbacks.onToolStart({
        toolCallId,
        name: 'listFiles',
        label: '查看目录',
        argsSummary: '工作区文件树',
      });

      const entries = Object.entries(workspace.files)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filePath, content]) => {
          const lines = content.split('\n').length;
          const locked = PROTECTED_FILES.has(filePath) ? ' [protected]' : '';
          return `${filePath} (${lines} lines)${locked}`;
        });

      const summary = `${entries.length} 个文件`;
      callbacks.onToolEnd({
        toolCallId,
        name: 'listFiles',
        ok: true,
        summary,
        durationMs: Math.max(1, Date.now() - startedAt),
        detail: {
          files: entries,
        },
      });

      return {
        count: entries.length,
        files: entries,
      };
    },
  });

  const readFile = tool({
    description: 'Read the full contents of a file with 1-based line numbers for accurate editing.',
    parameters: z.object({
      path: z.string().describe('Relative file path, e.g. src/App.tsx'),
    }),
    execute: async ({ path: rawPath }) => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'readFile',
        label: '查看文件',
        argsSummary: displayPath,
        filePath: displayPath,
      });

      if (!normalized.ok) {
        callbacks.onToolEnd({
          toolCallId,
          name: 'readFile',
          ok: false,
          summary: normalized.error,
          filePath: displayPath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: normalized.error },
        });
        return { ok: false, error: normalized.error };
      }

      const content = workspace.files[normalized.path];
      if (content === undefined) {
        const msg = `File not found: ${normalized.path}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'readFile',
          ok: false,
          summary: '文件不存在',
          filePath: normalized.path,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      const lines = content.split('\n');
      const numbered = lines.map((line, i) => `${i + 1}: ${line}`).join('\n');

      callbacks.onToolEnd({
        toolCallId,
        name: 'readFile',
        ok: true,
        summary: `${lines.length} 行`,
        filePath: normalized.path,
        durationMs: Math.max(1, Date.now() - startedAt),
        detail: {
          lineCount: lines.length,
          readPreview: truncatePreview(content, MAX_DIFF_SEGMENT_CHARS),
        },
      });

      return {
        ok: true,
        path: normalized.path,
        lineCount: lines.length,
        content: numbered,
      };
    },
  });

  const writeFile = tool({
    description:
      'Create a new file or completely overwrite an existing file. Cannot overwrite protected bridge/db files.',
    parameters: z.object({
      path: z.string().describe('Relative file path, e.g. src/components/Header.tsx'),
      content: z.string().describe('Complete file contents to write'),
    }),
    execute: async ({ path: rawPath, content }) => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;
      const lineCount = content.split('\n').length;

      callbacks.onToolStart({
        toolCallId,
        name: 'writeFile',
        label: '生成文件',
        argsSummary: displayPath,
        filePath: displayPath,
        detail: {
          lineCount,
        },
      });

      if (!normalized.ok) {
        callbacks.onToolEnd({
          toolCallId,
          name: 'writeFile',
          ok: false,
          summary: normalized.error,
          filePath: displayPath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: normalized.error },
        });
        return { ok: false, error: normalized.error };
      }

      const filePath = normalized.path;

      if (PROTECTED_FILES.has(filePath)) {
        const msg = `Protected system file cannot be modified: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'writeFile',
          ok: false,
          summary: '受保护系统文件',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      const byteSize = Buffer.byteLength(content, 'utf8');
      if (byteSize > VFS_LIMITS.MAX_FILE_BYTES) {
        const msg = `File exceeds 100KB limit (${Math.round(byteSize / 1024)}KB): ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'writeFile',
          ok: false,
          summary: '超出大小限制',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      const isNew = workspace.files[filePath] === undefined;
      if (isNew && Object.keys(workspace.files).length >= VFS_LIMITS.MAX_FILE_COUNT) {
        const msg = `Maximum file count (${VFS_LIMITS.MAX_FILE_COUNT}) reached.`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'writeFile',
          ok: false,
          summary: '超出文件数上限',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      workspace.files[filePath] = content;
      workspace.changedFiles.add(filePath);
      await callbacks.onFileUpsert(filePath, content);

      const summary = isNew ? `+${lineCount} 行` : `更新 ${lineCount} 行`;
      callbacks.onToolEnd({
        toolCallId,
        name: 'writeFile',
        ok: true,
        summary,
        filePath,
        durationMs: Math.max(1, Date.now() - startedAt),
        detail: {
          isNew,
          lineCount,
          contentPreview: truncatePreview(content, MAX_CODE_PREVIEW_CHARS),
        },
      });

      return { ok: true, path: filePath, lineCount, created: isNew };
    },
  });

  const replaceInFile = tool({
    description:
      'Replace an exact substring in an existing file. Preferred for targeted edits. If oldText is not found, read the file again or fall back to writeFile.',
    parameters: z.object({
      path: z.string().describe('Relative file path, e.g. src/App.tsx'),
      oldText: z.string().describe('Exact text block to find and replace'),
      newText: z.string().describe('Replacement text'),
    }),
    execute: async ({ path: rawPath, oldText, newText }) => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'replaceInFile',
        label: '修改文件',
        argsSummary: displayPath,
        filePath: displayPath,
      });

      if (!normalized.ok) {
        callbacks.onToolEnd({
          toolCallId,
          name: 'replaceInFile',
          ok: false,
          summary: normalized.error,
          filePath: displayPath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: normalized.error },
        });
        return { ok: false, error: normalized.error };
      }

      const filePath = normalized.path;
      if (PROTECTED_FILES.has(filePath)) {
        const msg = `Protected system file cannot be modified: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'replaceInFile',
          ok: false,
          summary: '受保护系统文件',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      const existing = workspace.files[filePath];
      if (existing === undefined) {
        const msg = `File not found: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'replaceInFile',
          ok: false,
          summary: '文件不存在',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      if (!oldText || !existing.includes(oldText)) {
        const msg =
          'Target oldText not found in file. Call readFile to inspect exact text, or use writeFile to overwrite.';
        callbacks.onToolEnd({
          toolCallId,
          name: 'replaceInFile',
          ok: false,
          summary: '未找到精确匹配片段',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: {
            oldText: truncatePreview(oldText, MAX_DIFF_SEGMENT_CHARS),
            errorMessage: msg,
          },
        });
        return { ok: false, error: msg };
      }

      const updated = existing.replace(oldText, newText);
      const byteSize = Buffer.byteLength(updated, 'utf8');
      if (byteSize > VFS_LIMITS.MAX_FILE_BYTES) {
        const msg = `Updated file exceeds 100KB limit: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'replaceInFile',
          ok: false,
          summary: '超出大小限制',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      workspace.files[filePath] = updated;
      workspace.changedFiles.add(filePath);
      await callbacks.onFileUpsert(filePath, updated);

      const oldLines = oldText.split('\n').length;
      const newLines = newText.split('\n').length;
      callbacks.onToolEnd({
        toolCallId,
        name: 'replaceInFile',
        ok: true,
        summary: `+${newLines}/-${oldLines} 行`,
        filePath,
        durationMs: Math.max(1, Date.now() - startedAt),
        detail: {
          oldText: truncatePreview(oldText, MAX_DIFF_SEGMENT_CHARS),
          newText: truncatePreview(newText, MAX_DIFF_SEGMENT_CHARS),
        },
      });

      return { ok: true, path: filePath };
    },
  });

  const deleteFile = tool({
    description: 'Delete a non-essential file from the project workspace.',
    parameters: z.object({
      path: z.string().describe('Relative file path to remove'),
    }),
    execute: async ({ path: rawPath }) => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'deleteFile',
        label: '删除文件',
        argsSummary: displayPath,
        filePath: displayPath,
      });

      if (!normalized.ok) {
        callbacks.onToolEnd({
          toolCallId,
          name: 'deleteFile',
          ok: false,
          summary: normalized.error,
          filePath: displayPath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: normalized.error },
        });
        return { ok: false, error: normalized.error };
      }

      const filePath = normalized.path;
      if (UNDELETABLE_FILES.has(filePath)) {
        const msg = `Entry or protected file cannot be deleted: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'deleteFile',
          ok: false,
          summary: '入口文件不可删除',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      if (workspace.files[filePath] === undefined) {
        const msg = `File does not exist: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'deleteFile',
          ok: false,
          summary: '文件不存在',
          filePath,
          durationMs: Math.max(1, Date.now() - startedAt),
          detail: { errorMessage: msg },
        });
        return { ok: false, error: msg };
      }

      delete workspace.files[filePath];
      workspace.changedFiles.add(filePath);
      await callbacks.onFileDelete(filePath);

      callbacks.onToolEnd({
        toolCallId,
        name: 'deleteFile',
        ok: true,
        summary: '已删除',
        filePath,
        durationMs: Math.max(1, Date.now() - startedAt),
      });

      return { ok: true, path: filePath };
    },
  });

  const searchImages = tool({
    description:
      'Search real, verified stock photography URLs (Unsplash / Pexels / Wikimedia Commons). Always use this tool whenever the web app needs real photos (hero banners, food, products, interiors, portraits, landscapes) instead of guessing or fabricating URLs.',
    parameters: z.object({
      query: z
        .string()
        .min(1)
        .max(120)
        .describe(
          'Concise 2-4 word English photographic search query, e.g. "sourdough bread" or "pour over coffee"',
        ),
      count: z
        .number()
        .int()
        .min(1)
        .max(6)
        .optional()
        .describe('Number of photos to return (1-6, default 4)'),
      orientation: z
        .enum(['landscape', 'portrait', 'squarish'])
        .optional()
        .describe('Preferred aspect orientation for the photos'),
    }),
    execute: async ({ query, count = 4, orientation }) => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      const trimmedQuery = query.trim();

      callbacks.onToolStart({
        toolCallId,
        name: 'searchImages',
        label: '查找配图',
        argsSummary: `"${trimmedQuery}"`,
        detail: {
          kind: 'images',
          query: trimmedQuery,
        },
      });

      const result = await searchStockImages({
        query: trimmedQuery,
        count,
        orientation,
      });

      const providerLabel = PROVIDER_DISPLAY_NAME[result.provider];
      const durationMs = Math.max(1, Date.now() - startedAt);

      if (!result.ok || result.images.length === 0) {
        const errorMsg = result.error || '未找到匹配的高清实拍图片';
        callbacks.onToolEnd({
          toolCallId,
          name: 'searchImages',
          ok: false,
          summary: `未找到结果 · ${providerLabel}`,
          durationMs,
          detail: {
            kind: 'images',
            query: trimmedQuery,
            provider: result.provider,
            images: [],
            errorMessage: errorMsg,
          },
        });
        return {
          ok: false,
          provider: result.provider,
          query: trimmedQuery,
          images: [],
          error: errorMsg,
          hint: 'Try a simpler 1-2 word English subject query (e.g. "bread" or "coffee").',
        };
      }

      const summary = `${result.images.length} 张 · ${providerLabel}`;
      callbacks.onToolEnd({
        toolCallId,
        name: 'searchImages',
        ok: true,
        summary,
        durationMs,
        detail: {
          kind: 'images',
          query: trimmedQuery,
          provider: result.provider,
          images: result.images,
        },
      });

      return {
        ok: true,
        provider: result.provider,
        query: trimmedQuery,
        count: result.images.length,
        images: result.images.map((img) => ({
          url: img.url,
          alt: img.alt,
          width: img.width,
          height: img.height,
          author: img.author,
          source: img.source,
        })),
      };
    },
  });

  const baseTools = {
    listFiles,
    readFile,
    writeFile,
    replaceInFile,
    deleteFile,
    searchImages,
  };

  if (!callbacks.execCommand) {
    return baseTools;
  }

  const execCommandFn = callbacks.execCommand;
  const runCommand = tool({
    description:
      'Execute a safe, whitelisted command inside the isolated Docker container workspace. Supports typechecking (`npx tsc --noEmit`, `npx vue-tsc --noEmit`), production build (`npm run build`), installing lightweight third-party packages (`npm install <pkg>`), testing local Hono API routes (`curl -s http://127.0.0.1:3000/api/...`), and file inspection (`ls`, `cat`, `grep`). Shell operators (;, &&, |, >) are blocked.',
    parameters: z.object({
      command: z
        .string()
        .min(1)
        .max(500)
        .describe(
          'Single whitelisted command to execute, e.g. "npx vue-tsc --noEmit", "npm install echarts", "npm run build", or "curl -s http://127.0.0.1:3000/api/health"',
        ),
    }),
    execute: async ({ command }) => {
      const startedAt = Date.now();
      const toolCallId = `tc_${nanoid(8)}`;
      const trimmed = command.trim();

      callbacks.onToolStart({
        toolCallId,
        name: 'runCommand',
        label: '运行检查',
        argsSummary: trimmed,
        detail: {
          kind: 'command',
          command: trimmed,
        },
      });

      const res = await execCommandFn(trimmed);
      const durationMs = Math.max(1, Date.now() - startedAt);
      const outputText = res.output || res.error || '';
      const summary = res.ok
        ? 'exit 0 · 通过'
        : `exit ${res.exitCode}${res.error ? ` · ${res.error.slice(0, 40)}` : ''}`;

      callbacks.onToolEnd({
        toolCallId,
        name: 'runCommand',
        ok: res.ok,
        summary,
        durationMs,
        detail: {
          kind: 'command',
          command: res.command,
          exitCode: res.exitCode,
          output: outputText,
          truncated: res.truncated,
          errorMessage: res.ok ? undefined : res.error || outputText.slice(0, 300),
        },
      });

      return {
        ok: res.ok,
        command: res.command,
        exitCode: res.exitCode,
        output: outputText || '(no output — passed cleanly)',
        truncated: res.truncated,
      };
    },
  });

  return {
    ...baseTools,
    runCommand,
  };
}
