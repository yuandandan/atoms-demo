import {
  type FileMap,
  PROTECTED_FILES,
  UNDELETABLE_FILES,
  VFS_LIMITS,
  normalizeVfsPath,
} from '@atoms-demo/shared';
import { tool } from 'ai';
import { nanoid } from 'nanoid';
import { z } from 'zod';

export interface VfsToolCallbacks {
  onToolStart: (info: {
    toolCallId: string;
    name: string;
    argsSummary: string;
    filePath?: string;
  }) => void;
  onToolEnd: (info: {
    toolCallId: string;
    name: string;
    ok: boolean;
    summary: string;
    filePath?: string;
  }) => void;
  onFileUpsert: (path: string, content: string) => void;
  onFileDelete: (path: string) => void;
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
      const toolCallId = `tc_${nanoid(8)}`;
      callbacks.onToolStart({
        toolCallId,
        name: 'listFiles',
        argsSummary: 'Inspect workspace file tree',
      });

      const entries = Object.entries(workspace.files)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([filePath, content]) => {
          const lines = content.split('\n').length;
          const locked = PROTECTED_FILES.has(filePath) ? ' [protected]' : '';
          return `${filePath} (${lines} lines)${locked}`;
        });

      const summary = `${entries.length} files`;
      callbacks.onToolEnd({
        toolCallId,
        name: 'listFiles',
        ok: true,
        summary,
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
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'readFile',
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
          summary: msg,
          filePath: normalized.path,
        });
        return { ok: false, error: msg };
      }

      const lines = content.split('\n');
      const numbered = lines.map((line, i) => `${i + 1}: ${line}`).join('\n');

      callbacks.onToolEnd({
        toolCallId,
        name: 'readFile',
        ok: true,
        summary: `Read ${lines.length} lines`,
        filePath: normalized.path,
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
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'writeFile',
        argsSummary: displayPath,
        filePath: displayPath,
      });

      if (!normalized.ok) {
        callbacks.onToolEnd({
          toolCallId,
          name: 'writeFile',
          ok: false,
          summary: normalized.error,
          filePath: displayPath,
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
          summary: msg,
          filePath,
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
          summary: msg,
          filePath,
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
          summary: msg,
          filePath,
        });
        return { ok: false, error: msg };
      }

      workspace.files[filePath] = content;
      workspace.changedFiles.add(filePath);
      callbacks.onFileUpsert(filePath, content);

      const lineCount = content.split('\n').length;
      const summary = isNew ? `Created (${lineCount} lines)` : `Updated (${lineCount} lines)`;
      callbacks.onToolEnd({
        toolCallId,
        name: 'writeFile',
        ok: true,
        summary,
        filePath,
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
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'replaceInFile',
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
          summary: msg,
          filePath,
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
          summary: msg,
          filePath,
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
          summary: 'No exact match found',
          filePath,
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
          summary: msg,
          filePath,
        });
        return { ok: false, error: msg };
      }

      workspace.files[filePath] = updated;
      workspace.changedFiles.add(filePath);
      callbacks.onFileUpsert(filePath, updated);

      callbacks.onToolEnd({
        toolCallId,
        name: 'replaceInFile',
        ok: true,
        summary: 'Patched section',
        filePath,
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
      const toolCallId = `tc_${nanoid(8)}`;
      const normalized = normalizeVfsPath(rawPath);
      const displayPath = normalized.ok ? normalized.path : rawPath;

      callbacks.onToolStart({
        toolCallId,
        name: 'deleteFile',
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
          summary: msg,
          filePath,
        });
        return { ok: false, error: msg };
      }

      if (workspace.files[filePath] === undefined) {
        const msg = `File does not exist: ${filePath}`;
        callbacks.onToolEnd({
          toolCallId,
          name: 'deleteFile',
          ok: false,
          summary: msg,
          filePath,
        });
        return { ok: false, error: msg };
      }

      delete workspace.files[filePath];
      workspace.changedFiles.add(filePath);
      callbacks.onFileDelete(filePath);

      callbacks.onToolEnd({
        toolCallId,
        name: 'deleteFile',
        ok: true,
        summary: 'Deleted file',
        filePath,
      });

      return { ok: true, path: filePath };
    },
  });

  return {
    listFiles,
    readFile,
    writeFile,
    replaceInFile,
    deleteFile,
  };
}
