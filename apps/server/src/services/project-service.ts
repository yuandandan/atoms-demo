import type { FileMap, SandboxMode } from '@atoms-demo/shared';
import { nanoid } from 'nanoid';
import {
  EXAMPLE_PROJECTS,
  createContainerStarterFiles,
  createStarterFiles,
} from '../agent/template.js';
import { env } from '../config.js';
import { parseFilesJson, prisma } from '../db.js';
import { ForbiddenError, NotFoundError, SYSTEM_OWNER_TOKEN } from '../lib/auth.js';
import { logInfo } from '../middleware/logger.js';
import {
  copyProjectUploads,
  copyReferencedProjectUploads,
  rewriteAttachmentUrlsForFork,
} from './upload-service.js';

export { SYSTEM_OWNER_TOKEN };

/**
 * Idempotently seeds the 2 built-in showcase example projects along with
 * their initial versions, welcome messages, and real cloud database records.
 */
export async function ensureExampleProjectsSeeded() {
  for (const def of EXAMPLE_PROJECTS) {
    const existing = await prisma.project.findUnique({
      where: { id: def.id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });

    if (existing) {
      // Backfill rich trace steps, durationMs, token usage & context tokens for existing seeded examples
      const hasRichTrace = existing.messages.some(
        (m) =>
          m.role === 'assistant' &&
          Boolean(m.stepsJson) &&
          m.durationMs !== null &&
          m.promptTokens !== null &&
          m.completionTokens !== null &&
          Boolean(m.reasoningEffort),
      );
      const needsContextTokens = existing.lastContextTokens === null;
      if (!hasRichTrace || needsContextTokens) {
        const baseTime = existing.createdAt.getTime();
        await prisma.$transaction(async (tx) => {
          if (needsContextTokens) {
            await tx.project.update({
              where: { id: def.id },
              data: { lastContextTokens: def.lastContextTokens },
            });
          }
          if (!hasRichTrace) {
            await tx.message.deleteMany({ where: { projectId: def.id } });
            await tx.message.createMany({
              data: [
                {
                  projectId: def.id,
                  role: 'user',
                  content: def.initialPrompt,
                  createdAt: new Date(baseTime),
                },
                {
                  projectId: def.id,
                  role: 'assistant',
                  agentRole: 'engineer',
                  content: def.engineerSummary,
                  stepsJson: JSON.stringify(def.seedSteps),
                  versionNumber: 1,
                  durationMs: def.durationMs,
                  model: env.deepseekModel,
                  promptTokens: def.promptTokens,
                  completionTokens: def.completionTokens,
                  reasoningEffort: def.reasoningEffort,
                  createdAt: new Date(baseTime + def.durationMs),
                },
              ],
            });
          }
        });
        logInfo('example_project_trace_backfilled', { projectId: def.id });
      }
      continue;
    }

    const baseTime = Date.now() - 120_000;
    await prisma.$transaction(async (tx) => {
      await tx.project.create({
        data: {
          id: def.id,
          ownerToken: SYSTEM_OWNER_TOKEN,
          name: def.name,
          description: def.description,
          template: 'react-tailwind-db',
          filesJson: JSON.stringify(def.files),
          currentVersion: 1,
          isExample: true,
          lastContextTokens: def.lastContextTokens,
        },
      });

      await tx.projectVersion.create({
        data: {
          projectId: def.id,
          versionNumber: 1,
          title: `初始化 ${def.name}`,
          filesJson: JSON.stringify(def.files),
          changedFilesJson: JSON.stringify(Object.keys(def.files)),
        },
      });

      await tx.message.createMany({
        data: [
          {
            projectId: def.id,
            role: 'user',
            content: def.initialPrompt,
            createdAt: new Date(baseTime),
          },
          {
            projectId: def.id,
            role: 'assistant',
            agentRole: 'engineer',
            content: def.engineerSummary,
            stepsJson: JSON.stringify(def.seedSteps),
            versionNumber: 1,
            durationMs: def.durationMs,
            model: env.deepseekModel,
            promptTokens: def.promptTokens,
            completionTokens: def.completionTokens,
            reasoningEffort: def.reasoningEffort,
            createdAt: new Date(baseTime + def.durationMs),
          },
        ],
      });

      if (def.records.length > 0) {
        await tx.appRecord.createMany({
          data: def.records.map((rec) => ({
            projectId: def.id,
            collection: rec.collection,
            dataJson: JSON.stringify(rec.data),
          })),
        });
      }
    });

    logInfo('example_project_seeded', {
      projectId: def.id,
      name: def.name,
      recordsCount: def.records.length,
    });
  }
}

export async function createBlankProject(
  ownerToken: string,
  name?: string,
  sandboxMode: SandboxMode = 'browser',
) {
  const files = sandboxMode === 'container' ? createContainerStarterFiles() : createStarterFiles();
  const projectName = name?.trim() || '未命名应用';

  return prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        ownerToken,
        name: projectName,
        description: '',
        template: sandboxMode === 'container' ? 'fullstack-container' : 'react-tailwind-db',
        sandboxMode,
        filesJson: JSON.stringify(files),
        currentVersion: 1,
        isExample: false,
      },
    });

    await tx.projectVersion.create({
      data: {
        projectId: project.id,
        versionNumber: 1,
        title: '初始化工作区模板',
        filesJson: JSON.stringify(files),
        changedFilesJson: JSON.stringify(Object.keys(files)),
      },
    });

    return project;
  });
}

/**
 * Forks an example or shared project into the caller's own ownerToken workspace,
 * preserving all files, messages, versions, and app_records without mutating the source.
 */
export async function forkProjectForOwner(
  sourceProjectId: string,
  targetOwnerToken: string,
  overrideFiles?: FileMap,
  customName?: string,
) {
  const source = await prisma.project.findUnique({
    where: { id: sourceProjectId },
    include: {
      messages: { orderBy: { createdAt: 'asc' } },
      versions: { orderBy: { versionNumber: 'asc' } },
      appRecords: { orderBy: { createdAt: 'asc' } },
    },
  });

  if (!source) {
    throw new NotFoundError(`Project not found: ${sourceProjectId}`);
  }

  const filesToUse = overrideFiles ?? parseFilesJson(source.filesJson);
  const newName = customName?.trim() || `${source.name} (副本)`;

  const forked = await prisma.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: {
        ownerToken: targetOwnerToken,
        name: newName,
        description: source.description,
        template: source.template,
        sandboxMode: source.sandboxMode,
        filesJson: JSON.stringify(filesToUse),
        currentVersion: source.currentVersion,
        isExample: false,
        contextSummary: source.contextSummary,
        contextCompactedCount: source.contextCompactedCount,
        lastContextTokens: source.lastContextTokens,
      },
    });

    if (source.versions.length > 0) {
      await tx.projectVersion.createMany({
        data: source.versions.map((v) => ({
          projectId: created.id,
          versionNumber: v.versionNumber,
          title: v.title,
          filesJson: v.filesJson,
          changedFilesJson: v.changedFilesJson,
        })),
      });
    } else {
      await tx.projectVersion.create({
        data: {
          projectId: created.id,
          versionNumber: 1,
          title: 'Fork 初始化快照',
          filesJson: JSON.stringify(filesToUse),
          changedFilesJson: JSON.stringify(Object.keys(filesToUse)),
        },
      });
    }

    if (source.messages.length > 0) {
      await tx.message.createMany({
        data: source.messages.map((m) => ({
          projectId: created.id,
          role: m.role,
          agentRole: m.agentRole,
          content: m.content,
          stepsJson: m.stepsJson,
          attachmentsJson: rewriteAttachmentUrlsForFork(m.attachmentsJson, source.id, created.id),
          versionNumber: m.versionNumber,
          durationMs: m.durationMs,
          model: m.model,
          promptTokens: m.promptTokens,
          completionTokens: m.completionTokens,
          reasoningEffort: m.reasoningEffort,
          createdAt: m.createdAt,
        })),
      });
    }

    if (source.appRecords.length > 0) {
      await tx.appRecord.createMany({
        data: source.appRecords.map((r) => ({
          projectId: created.id,
          collection: r.collection,
          dataJson: r.dataJson,
        })),
      });
    }

    return created;
  });

  await copyProjectUploads(source.id, forked.id);

  // Also rewrite any /api/uploads/<sourceId>/ references inside the forked project's files
  const srcPrefix = `/api/uploads/${source.id}/`;
  const dstPrefix = `/api/uploads/${forked.id}/`;
  if (forked.filesJson.includes(srcPrefix)) {
    const rewrittenFilesJson = forked.filesJson.split(srcPrefix).join(dstPrefix);
    await prisma.project.update({
      where: { id: forked.id },
      data: { filesJson: rewrittenFilesJson },
    });
  }

  return forked;
}

/**
 * Cleanly forks a LIVE published share snapshot into the caller's own workspace.
 * NEVER copies author's private messages, historical versions, context summaries,
 * or private app records; only copies frozen published files and upload assets
 * explicitly referenced in those files.
 */
export async function forkFromPublishedShare(params: {
  sourceProjectId: string;
  targetOwnerToken: string;
  frozenFiles: FileMap;
  customName?: string;
}) {
  const { sourceProjectId, targetOwnerToken, frozenFiles, customName } = params;
  const source = await prisma.project.findUnique({
    where: { id: sourceProjectId },
    select: {
      id: true,
      name: true,
      description: true,
      template: true,
      sandboxMode: true,
    },
  });

  if (!source) {
    throw new NotFoundError(`Source project not found: ${sourceProjectId}`);
  }

  const newName = customName?.trim() || `${source.name} (副本)`;
  const rawFilesJson = JSON.stringify(frozenFiles);

  const forked = await prisma.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: {
        ownerToken: targetOwnerToken,
        name: newName,
        description: source.description,
        template: source.template,
        sandboxMode: source.sandboxMode,
        filesJson: rawFilesJson,
        currentVersion: 1,
        isExample: false,
      },
    });

    const srcPrefix = `/api/uploads/${source.id}/`;
    const dstPrefix = `/api/uploads/${created.id}/`;
    const finalFilesJson = rawFilesJson.includes(srcPrefix)
      ? rawFilesJson.split(srcPrefix).join(dstPrefix)
      : rawFilesJson;

    if (finalFilesJson !== rawFilesJson) {
      await tx.project.update({
        where: { id: created.id },
        data: { filesJson: finalFilesJson },
      });
    }

    await tx.projectVersion.create({
      data: {
        projectId: created.id,
        versionNumber: 1,
        title: '从公开分享应用复制初始化',
        filesJson: finalFilesJson,
        changedFilesJson: JSON.stringify(Object.keys(frozenFiles)),
      },
    });

    return { ...created, filesJson: finalFilesJson };
  });

  await copyReferencedProjectUploads(source.id, forked.id, rawFilesJson);

  return forked;
}

/**
 * Ensures the caller has write ownership of a project.
 * - Built-in examples (`isExample === true`) auto-fork into the caller's workspace.
 * - Own projects (`ownerToken === caller`) are returned directly.
 * - Another user's private project is STRICTLY rejected with ForbiddenError (never forked).
 */
export async function ensureWritableProject(projectId: string, ownerToken: string) {
  const existing = await prisma.project.findUnique({ where: { id: projectId } });
  if (!existing) {
    throw new NotFoundError(`Project not found: ${projectId}`);
  }
  if (existing.isExample) {
    const forked = await forkProjectForOwner(existing.id, ownerToken);
    return { project: forked, forked: true, fromProjectId: existing.id };
  }
  if (existing.ownerToken !== ownerToken) {
    throw new ForbiddenError('无权限操作该项目');
  }
  return { project: existing, forked: false, fromProjectId: null as string | null };
}

export function generateDeploySlug(projectName: string): string {
  const asciiBase = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  const suffix = nanoid(6)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, 'x');
  return asciiBase ? `${asciiBase}-${suffix}` : `app-${suffix}`;
}
