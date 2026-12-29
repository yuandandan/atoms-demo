import {
  APP_DATA_LIMITS,
  type DeployMode,
  type DeploymentStatus,
  PROTECTED_FILES,
  REASONING_EFFORTS,
  type ReasoningEffort,
  type SandboxMode,
  VFS_LIMITS,
  isValidCollectionName,
  normalizeVfsPath,
  sandboxModeSchema,
} from '@atoms-demo/shared';
import { TRPCError, initTRPC } from '@trpc/server';
import { z } from 'zod';
import {
  MIN_MESSAGES_FOR_MANUAL_COMPACT,
  compactProjectContextManually,
  computeContextUsage,
} from '../agent/context-manager.js';
import { env, getEffectiveImageSearchProvider } from '../config.js';
import {
  parseAttachmentsJson,
  parseFilesJson,
  parseJsonSafe,
  parseStepsJson,
  parseStringArrayJson,
  prisma,
} from '../db.js';
import {
  assertProjectOwnerAccess,
  assertProjectReadAccess,
  ownerTokenSchema,
  toTrpcError,
} from '../lib/auth.js';
import { logError } from '../middleware/logger.js';
import { getSandboxPolicyLimits, sandboxManager } from '../sandbox/index.js';
import {
  createBlankProject,
  ensureWritableProject,
  forkFromPublishedShare,
  forkProjectForOwner,
  generateDeploySlug,
} from '../services/project-service.js';
import {
  deleteProjectSqliteRow,
  getProjectSqliteSummary,
  listProjectSqliteRows,
} from '../services/project-sqlite-service.js';

const t = initTRPC.create();
const publicProcedure = t.procedure;
const router = t.router;

async function requireProjectReadAccess(projectId: string, ownerToken: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      ownerToken: true,
      isExample: true,
      sandboxMode: true,
    },
  });
  if (!project) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
  }
  try {
    assertProjectReadAccess(project, ownerToken);
  } catch (err) {
    throw toTrpcError(err);
  }
  return project;
}

async function requireProjectOwnerAccess(projectId: string, ownerToken: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      ownerToken: true,
      isExample: true,
      sandboxMode: true,
      filesJson: true,
    },
  });
  if (!project) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
  }
  try {
    assertProjectOwnerAccess(project, ownerToken);
  } catch (err) {
    throw toTrpcError(err);
  }
  return project;
}

export const appRouter = router({
  system: router({
    info: publicProcedure.query(async () => ({
      provider: 'DeepSeek',
      model: env.deepseekModel,
      twoStagePlanner: true,
      agentMaxSteps: env.agentMaxSteps,
      llmConfigured: Boolean(env.deepseekApiKey),
      visionEnabled: true,
      imageSearchProvider: getEffectiveImageSearchProvider(),
      contextWindowTokens: env.contextWindowTokens,
      defaultReasoningEffort: env.defaultReasoningEffort,
      supportedReasoningEfforts: [...REASONING_EFFORTS],
      containerSandboxAvailable: await sandboxManager.isContainerSandboxAvailable(),
      sandboxLimits: getSandboxPolicyLimits(),
    })),
  }),

  project: router({
    list: publicProcedure
      .input(z.object({ ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        const projects = await prisma.project.findMany({
          where: {
            OR: [{ ownerToken: input.ownerToken }, { isExample: true }],
          },
          orderBy: [{ isExample: 'asc' }, { updatedAt: 'desc' }],
          select: {
            id: true,
            name: true,
            description: true,
            sandboxMode: true,
            currentVersion: true,
            isExample: true,
            createdAt: true,
            updatedAt: true,
            deployment: {
              select: {
                slug: true,
                versionNumber: true,
                status: true,
                deployMode: true,
                updatedAt: true,
              },
            },
            _count: {
              select: {
                appRecords: true,
                messages: true,
              },
            },
          },
        });

        return projects.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          sandboxMode: (p.sandboxMode === 'container' ? 'container' : 'browser') as SandboxMode,
          currentVersion: p.currentVersion,
          isExample: p.isExample,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
          deployment: p.deployment
            ? {
                slug: p.deployment.slug,
                versionNumber: p.deployment.versionNumber,
                status: (p.deployment.status === 'paused' ? 'paused' : 'live') as DeploymentStatus,
                deployMode: (p.deployment.deployMode === 'container'
                  ? 'container'
                  : 'snapshot') as DeployMode,
                updatedAt: p.deployment.updatedAt.toISOString(),
              }
            : null,
          recordCount: p._count.appRecords,
          messageCount: p._count.messages,
        }));
      }),

    get: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        const project = await prisma.project.findUnique({
          where: { id: input.projectId },
          include: {
            messages: { orderBy: { createdAt: 'asc' } },
            versions: {
              orderBy: { versionNumber: 'desc' },
              select: {
                id: true,
                versionNumber: true,
                title: true,
                changedFilesJson: true,
                createdAt: true,
              },
            },
            deployment: true,
            _count: { select: { appRecords: true } },
          },
        });

        if (!project) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
        }
        if (!project.isExample && project.ownerToken !== input.ownerToken) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'No access to this project' });
        }

        const files = parseFilesJson(project.filesJson);
        const contextUsage = computeContextUsage({
          files,
          messages: project.messages.map((m) => ({ role: m.role, content: m.content })),
          contextSummary: project.contextSummary,
          contextCompactedCount: project.contextCompactedCount,
          lastContextTokens: project.lastContextTokens,
          isExample: project.isExample,
        });

        return {
          id: project.id,
          name: project.name,
          description: project.description,
          template: project.template,
          sandboxMode: (project.sandboxMode === 'container'
            ? 'container'
            : 'browser') as SandboxMode,
          files,
          currentVersion: project.currentVersion,
          isExample: project.isExample,
          recordCount: project._count.appRecords,
          contextSummary: project.contextSummary ?? null,
          contextCompactedCount: project.contextCompactedCount,
          lastContextTokens: project.lastContextTokens ?? null,
          contextUsage,
          createdAt: project.createdAt.toISOString(),
          updatedAt: project.updatedAt.toISOString(),
          messages: project.messages.map((m) => ({
            id: m.id,
            role: m.role as 'user' | 'assistant',
            agentRole: (m.agentRole as 'planner' | 'engineer' | null) ?? null,
            content: m.content,
            steps: parseStepsJson(m.stepsJson),
            attachments: parseAttachmentsJson(m.attachmentsJson),
            versionNumber: m.versionNumber,
            durationMs: m.durationMs ?? null,
            model: m.model ?? null,
            promptTokens: m.promptTokens ?? null,
            completionTokens: m.completionTokens ?? null,
            reasoningEffort: (m.reasoningEffort as ReasoningEffort | null) ?? null,
            createdAt: m.createdAt.toISOString(),
          })),
          versions: project.versions.map((v) => ({
            id: v.id,
            versionNumber: v.versionNumber,
            title: v.title,
            changedFiles: parseStringArrayJson(v.changedFilesJson),
            createdAt: v.createdAt.toISOString(),
          })),
          deployment: project.deployment
            ? {
                id: project.deployment.id,
                slug: project.deployment.slug,
                versionNumber: project.deployment.versionNumber,
                status: (project.deployment.status === 'paused'
                  ? 'paused'
                  : 'live') as DeploymentStatus,
                deployMode: (project.deployment.deployMode === 'container'
                  ? 'container'
                  : 'snapshot') as DeployMode,
                publishedAt: project.deployment.publishedAt.toISOString(),
                updatedAt: project.deployment.updatedAt.toISOString(),
              }
            : null,
        };
      }),

    create: publicProcedure
      .input(
        z.object({
          ownerToken: ownerTokenSchema,
          name: z.string().min(1).max(80).optional(),
          sandboxMode: sandboxModeSchema.default('browser'),
        }),
      )
      .mutation(async ({ input }) => {
        if (input.sandboxMode === 'container') {
          const available = await sandboxManager.isContainerSandboxAvailable();
          if (!available) {
            throw new TRPCError({
              code: 'PRECONDITION_FAILED',
              message:
                '当前运行环境未检测到 Docker 容器引擎，请改用浏览器沙箱或部署至云端服务器体验。',
            });
          }
        }
        const created = await createBlankProject(input.ownerToken, input.name, input.sandboxMode);
        return {
          id: created.id,
          name: created.name,
          sandboxMode: (created.sandboxMode === 'container'
            ? 'container'
            : 'browser') as SandboxMode,
          currentVersion: created.currentVersion,
        };
      }),

    rename: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          name: z.string().trim().min(1).max(80),
        }),
      )
      .mutation(async ({ input }) => {
        const existing = await prisma.project.findUnique({ where: { id: input.projectId } });
        if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
        if (existing.isExample || existing.ownerToken !== input.ownerToken) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Cannot rename example or foreign project',
          });
        }
        const updated = await prisma.project.update({
          where: { id: input.projectId },
          data: { name: input.name },
        });
        return { id: updated.id, name: updated.name };
      }),

    delete: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const existing = await prisma.project.findUnique({
          where: { id: input.projectId },
          include: { deployment: true },
        });
        if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
        if (existing.isExample || existing.ownerToken !== input.ownerToken) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Cannot delete example or foreign project',
          });
        }
        await prisma.project.delete({ where: { id: input.projectId } });
        if (existing.sandboxMode === 'container') {
          await sandboxManager.dockerProvider.destroy(input.projectId, true).catch(() => {});
        }
        if (existing.deployment && existing.deployment.deployMode === 'container') {
          await sandboxManager.dockerProvider
            .destroyProdContainer(existing.deployment.slug, true)
            .catch(() => {});
        }
        return { ok: true };
      }),

    fork: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          name: z.string().trim().min(1).max(80).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const existing = await prisma.project.findUnique({
          where: { id: input.projectId },
          select: { id: true, isExample: true, ownerToken: true },
        });
        if (!existing) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
        }
        try {
          assertProjectReadAccess(existing, input.ownerToken, '无权限复制他人的私有项目');
        } catch (err) {
          throw toTrpcError(err);
        }
        const forked = await forkProjectForOwner(
          input.projectId,
          input.ownerToken,
          undefined,
          input.name,
        );
        return { id: forked.id, name: forked.name };
      }),

    saveFiles: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          files: z.record(z.string(), z.string()),
          title: z.string().trim().min(1).max(120).optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const entries = Object.entries(input.files);
        if (entries.length > VFS_LIMITS.MAX_FILE_COUNT) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `File count exceeds limit (${VFS_LIMITS.MAX_FILE_COUNT})`,
          });
        }

        let project: Awaited<ReturnType<typeof ensureWritableProject>>['project'];
        let forked: boolean;
        try {
          const resolved = await ensureWritableProject(input.projectId, input.ownerToken);
          project = resolved.project;
          forked = resolved.forked;
        } catch (err) {
          throw toTrpcError(err);
        }
        const existingFiles = parseFilesJson(project.filesJson);
        const nextFiles: Record<string, string> = {};
        const changedFiles: string[] = [];

        for (const [rawPath, content] of entries) {
          const normalized = normalizeVfsPath(rawPath);
          if (!normalized.ok) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: normalized.error });
          }
          if (Buffer.byteLength(content, 'utf8') > VFS_LIMITS.MAX_FILE_BYTES) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: `File exceeds 100KB limit: ${normalized.path}`,
            });
          }
          // Preserve protected system files unconditionally
          if (PROTECTED_FILES.has(normalized.path) && existingFiles[normalized.path]) {
            nextFiles[normalized.path] = existingFiles[normalized.path]!;
            continue;
          }
          nextFiles[normalized.path] = content;
          if (existingFiles[normalized.path] !== content) {
            changedFiles.push(normalized.path);
          }
        }

        // Also record deleted paths
        for (const oldPath of Object.keys(existingFiles)) {
          if (nextFiles[oldPath] === undefined) {
            if (PROTECTED_FILES.has(oldPath)) {
              nextFiles[oldPath] = existingFiles[oldPath]!;
            } else {
              changedFiles.push(oldPath);
            }
          }
        }

        const nextVersion = project.currentVersion + 1;
        const versionTitle =
          input.title ||
          (changedFiles.length > 0
            ? `手动编辑 ${changedFiles.slice(0, 2).join(', ')}`
            : '手动保存快照');

        if (project.sandboxMode === 'container') {
          try {
            await sandboxManager.dockerProvider.syncFiles(project.id, nextFiles);
          } catch (err) {
            logError('project_save_files_sync_failed', err, {
              projectId: project.id,
              nextVersion,
            });
            await sandboxManager.dockerProvider
              .syncFiles(project.id, existingFiles)
              .catch((restoreErr) => {
                logError('project_save_files_restore_failed', restoreErr, {
                  projectId: project.id,
                });
              });
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message: `容器工作区同步失败，已中止保存以保持文件一致：${err instanceof Error ? err.message : '未知错误'}`,
            });
          }
        }

        try {
          await prisma.$transaction(async (tx) => {
            await tx.projectVersion.create({
              data: {
                projectId: project.id,
                versionNumber: nextVersion,
                title: versionTitle,
                filesJson: JSON.stringify(nextFiles),
                changedFilesJson: JSON.stringify(changedFiles),
              },
            });

            await tx.project.update({
              where: { id: project.id },
              data: {
                filesJson: JSON.stringify(nextFiles),
                currentVersion: nextVersion,
              },
            });
          });
        } catch (err) {
          if (project.sandboxMode === 'container') {
            await sandboxManager.dockerProvider
              .syncFiles(project.id, existingFiles)
              .catch((restoreErr) => {
                logError('project_save_files_tx_compensate_failed', restoreErr, {
                  projectId: project.id,
                });
              });
          }
          throw err;
        }

        return {
          projectId: project.id,
          forked,
          versionNumber: nextVersion,
          title: versionTitle,
          changedFiles,
        };
      }),

    compactContext: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
        }),
      )
      .mutation(async ({ input }) => {
        try {
          return await compactProjectContextManually(input.projectId, input.ownerToken);
        } catch (err) {
          const code = err instanceof Error ? err.message : '';
          if (code === 'PROJECT_NOT_FOUND') {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'Project not found' });
          }
          if (code === 'PROJECT_FORBIDDEN') {
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Cannot compact example or foreign project',
            });
          }
          if (code === 'NOT_ENOUGH_MESSAGES') {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: `未压缩对话不足 ${MIN_MESSAGES_FOR_MANUAL_COMPACT} 条，暂无需压缩`,
            });
          }
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: err instanceof Error ? err.message : 'Context compaction failed',
          });
        }
      }),
  }),

  version: router({
    list: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        const versions = await prisma.projectVersion.findMany({
          where: { projectId: input.projectId },
          orderBy: { versionNumber: 'desc' },
        });
        return versions.map((v) => ({
          id: v.id,
          versionNumber: v.versionNumber,
          title: v.title,
          changedFiles: parseStringArrayJson(v.changedFilesJson),
          createdAt: v.createdAt.toISOString(),
        }));
      }),

    get: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          versionNumber: z.number().int().positive(),
        }),
      )
      .query(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        const version = await prisma.projectVersion.findUnique({
          where: {
            projectId_versionNumber: {
              projectId: input.projectId,
              versionNumber: input.versionNumber,
            },
          },
        });
        if (!version) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Version not found' });
        }
        return {
          id: version.id,
          versionNumber: version.versionNumber,
          title: version.title,
          files: parseFilesJson(version.filesJson),
          changedFiles: parseStringArrayJson(version.changedFilesJson),
          createdAt: version.createdAt.toISOString(),
        };
      }),

    rollback: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          targetVersion: z.number().int().positive(),
        }),
      )
      .mutation(async ({ input }) => {
        let project: Awaited<ReturnType<typeof ensureWritableProject>>['project'];
        let forked: boolean;
        try {
          const resolved = await ensureWritableProject(input.projectId, input.ownerToken);
          project = resolved.project;
          forked = resolved.forked;
        } catch (err) {
          throw toTrpcError(err);
        }

        const target = await prisma.projectVersion.findUnique({
          where: {
            projectId_versionNumber: {
              projectId: project.id,
              versionNumber: input.targetVersion,
            },
          },
        });
        if (!target) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: `Version v${input.targetVersion} not found`,
          });
        }

        const nextVersion = project.currentVersion + 1;
        const previousFiles = parseFilesJson(project.filesJson);
        const targetFiles = parseFilesJson(target.filesJson);
        const title = `回滚至 v${input.targetVersion} (${target.title})`;

        if (project.sandboxMode === 'container') {
          try {
            await sandboxManager.dockerProvider.syncFiles(project.id, targetFiles);
          } catch (err) {
            logError('version_rollback_sync_failed', err, {
              projectId: project.id,
              targetVersion: input.targetVersion,
              nextVersion,
            });
            await sandboxManager.dockerProvider
              .syncFiles(project.id, previousFiles)
              .catch((restoreErr) => {
                logError('version_rollback_restore_failed', restoreErr, {
                  projectId: project.id,
                  targetVersion: input.targetVersion,
                });
              });
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message: `容器工作区同步失败，已中止回滚以保证版本与运行环境一致：${err instanceof Error ? err.message : '未知错误'}`,
            });
          }
        }

        try {
          await prisma.$transaction(async (tx) => {
            await tx.projectVersion.create({
              data: {
                projectId: project.id,
                versionNumber: nextVersion,
                title,
                filesJson: target.filesJson,
                changedFilesJson: JSON.stringify(Object.keys(targetFiles)),
              },
            });

            await tx.project.update({
              where: { id: project.id },
              data: {
                filesJson: target.filesJson,
                currentVersion: nextVersion,
              },
            });

            await tx.message.create({
              data: {
                projectId: project.id,
                role: 'assistant',
                agentRole: 'engineer',
                content: `已将工作区回滚至历史版本 **v${input.targetVersion}**，并生成新快照 **v${nextVersion}**。`,
                versionNumber: nextVersion,
              },
            });
          });
        } catch (err) {
          if (project.sandboxMode === 'container') {
            await sandboxManager.dockerProvider
              .syncFiles(project.id, previousFiles)
              .catch((restoreErr) => {
                logError('version_rollback_tx_compensate_failed', restoreErr, {
                  projectId: project.id,
                  targetVersion: input.targetVersion,
                });
              });
          }
          throw err;
        }

        return {
          projectId: project.id,
          forked,
          versionNumber: nextVersion,
          files: targetFiles,
          title,
        };
      }),
  }),

  deployment: router({
    list: publicProcedure
      .input(z.object({ ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        const deps = await prisma.deployment.findMany({
          where: {
            project: {
              ownerToken: input.ownerToken,
              isExample: false,
            },
          },
          include: {
            project: {
              select: {
                id: true,
                name: true,
                sandboxMode: true,
                currentVersion: true,
              },
            },
          },
          orderBy: { updatedAt: 'desc' },
        });

        return Promise.all(
          deps.map(async (dep) => {
            const status: DeploymentStatus = dep.status === 'paused' ? 'paused' : 'live';
            const deployMode: DeployMode =
              dep.deployMode === 'container' ? 'container' : 'snapshot';
            const runtime =
              deployMode === 'container'
                ? await sandboxManager.dockerProvider
                    .getProdStatus(dep.slug, dep.projectId, true, status)
                    .catch(() => null)
                : null;
            return {
              id: dep.id,
              projectId: dep.project.id,
              projectName: dep.project.name,
              sandboxMode: (dep.project.sandboxMode === 'container'
                ? 'container'
                : 'browser') as SandboxMode,
              currentVersion: dep.project.currentVersion,
              slug: dep.slug,
              versionNumber: dep.versionNumber,
              status,
              deployMode,
              runtime,
              publishedAt: dep.publishedAt.toISOString(),
              updatedAt: dep.updatedAt.toISOString(),
            };
          }),
        );
      }),

    get: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        const dep = await prisma.deployment.findUnique({ where: { projectId: input.projectId } });
        if (!dep) return null;
        const status: DeploymentStatus = dep.status === 'paused' ? 'paused' : 'live';
        const deployMode: DeployMode = dep.deployMode === 'container' ? 'container' : 'snapshot';
        const runtime =
          deployMode === 'container'
            ? await sandboxManager.dockerProvider
                .getProdStatus(dep.slug, dep.projectId, true, status)
                .catch(() => null)
            : null;
        return {
          id: dep.id,
          projectId: dep.projectId,
          slug: dep.slug,
          versionNumber: dep.versionNumber,
          status,
          deployMode,
          runtime,
          publishedAt: dep.publishedAt.toISOString(),
          updatedAt: dep.updatedAt.toISOString(),
        };
      }),

    publish: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        let project: Awaited<ReturnType<typeof ensureWritableProject>>['project'];
        let forked: boolean;
        try {
          const resolved = await ensureWritableProject(input.projectId, input.ownerToken);
          project = resolved.project;
          forked = resolved.forked;
        } catch (err) {
          throw toTrpcError(err);
        }
        const existing = await prisma.deployment.findUnique({ where: { projectId: project.id } });
        const slug = existing?.slug ?? generateDeploySlug(project.name);
        const deployMode: DeployMode =
          project.sandboxMode === 'container' ? 'container' : 'snapshot';

        let runtime = null;
        let buildMs: number | undefined;
        if (deployMode === 'container') {
          const available = await sandboxManager.isContainerSandboxAvailable();
          if (!available) {
            throw new TRPCError({
              code: 'PRECONDITION_FAILED',
              message: '云端运行空间引擎当前不可用，无法发布独立全栈应用。',
            });
          }
          try {
            const files = parseFilesJson(project.filesJson);
            const result = await sandboxManager.dockerProvider.publishContainerDeployment(
              project.id,
              slug,
              files,
              project.ownerToken,
            );
            runtime = result.state;
            buildMs = result.buildMs;
          } catch (err) {
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message: err instanceof Error ? err.message : '容器构建与发布失败',
            });
          }
        }

        const dep = existing
          ? await prisma.deployment.update({
              where: { projectId: project.id },
              data: {
                versionNumber: project.currentVersion,
                filesJson: project.filesJson,
                status: 'live',
                deployMode,
              },
            })
          : await prisma.deployment.create({
              data: {
                projectId: project.id,
                slug,
                versionNumber: project.currentVersion,
                filesJson: project.filesJson,
                status: 'live',
                deployMode,
              },
            });

        return {
          projectId: project.id,
          forked,
          slug: dep.slug,
          versionNumber: dep.versionNumber,
          status: 'live' as DeploymentStatus,
          deployMode,
          runtime,
          buildMs,
          publishedAt: dep.publishedAt.toISOString(),
          updatedAt: dep.updatedAt.toISOString(),
        };
      }),

    pause: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const project = await prisma.project.findUnique({
          where: { id: input.projectId },
          include: { deployment: true },
        });
        if (!project || !project.deployment) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '未找到该项目的发布记录' });
        }
        if (project.isExample || project.ownerToken !== input.ownerToken) {
          throw new TRPCError({ code: 'FORBIDDEN', message: '无权限暂停该发布应用' });
        }

        const updated = await prisma.deployment.update({
          where: { projectId: project.id },
          data: { status: 'paused' },
        });

        if (updated.deployMode === 'container') {
          await sandboxManager.dockerProvider.stopProdContainer(updated.slug).catch(() => {});
        }

        return {
          ok: true,
          slug: updated.slug,
          status: 'paused' as DeploymentStatus,
          deployMode: (updated.deployMode === 'container' ? 'container' : 'snapshot') as DeployMode,
        };
      }),

    resume: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const project = await prisma.project.findUnique({
          where: { id: input.projectId },
          include: { deployment: true },
        });
        if (!project || !project.deployment) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '未找到该项目的发布记录' });
        }
        if (project.isExample || project.ownerToken !== input.ownerToken) {
          throw new TRPCError({ code: 'FORBIDDEN', message: '无权限恢复该发布应用' });
        }

        const updated = await prisma.deployment.update({
          where: { projectId: project.id },
          data: { status: 'live' },
        });

        // Scale-to-Zero: do not force-boot container on resume; next visitor request wakes it on demand
        return {
          ok: true,
          slug: updated.slug,
          status: 'live' as DeploymentStatus,
          deployMode: (updated.deployMode === 'container' ? 'container' : 'snapshot') as DeployMode,
        };
      }),

    unpublish: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const project = await prisma.project.findUnique({
          where: { id: input.projectId },
          include: { deployment: true },
        });
        if (!project || !project.deployment) {
          throw new TRPCError({ code: 'NOT_FOUND', message: '未找到该项目的发布记录' });
        }
        if (project.isExample || project.ownerToken !== input.ownerToken) {
          throw new TRPCError({ code: 'FORBIDDEN', message: '无权限取消发布该应用' });
        }

        const slug = project.deployment.slug;
        const deployMode = project.deployment.deployMode;
        await prisma.deployment.delete({ where: { projectId: project.id } });

        if (deployMode === 'container') {
          await sandboxManager.dockerProvider.destroyProdContainer(slug, true).catch(() => {});
        }

        return { ok: true, slug };
      }),

    getBySlug: publicProcedure
      .input(z.object({ slug: z.string().min(1) }))
      .query(async ({ input }) => {
        const dep = await prisma.deployment.findUnique({
          where: { slug: input.slug },
          include: {
            project: {
              select: {
                id: true,
                name: true,
                description: true,
              },
            },
          },
        });
        if (!dep) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Published application not found' });
        }
        const status: DeploymentStatus = dep.status === 'paused' ? 'paused' : 'live';
        return {
          id: dep.id,
          slug: dep.slug,
          projectId: dep.projectId,
          projectName: dep.project.name,
          description: dep.project.description,
          versionNumber: dep.versionNumber,
          status,
          deployMode: (dep.deployMode === 'container' ? 'container' : 'snapshot') as DeployMode,
          files: status === 'live' ? parseFilesJson(dep.filesJson) : {},
          publishedAt: dep.publishedAt.toISOString(),
          updatedAt: dep.updatedAt.toISOString(),
        };
      }),

    forkFromShare: publicProcedure
      .input(z.object({ slug: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const dep = await prisma.deployment.findUnique({ where: { slug: input.slug } });
        if (!dep) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Deployment not found' });
        }
        if (dep.status !== 'live') {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: '该应用当前已暂停访问，暂不支持复制',
          });
        }
        const frozenFiles = parseFilesJson(dep.filesJson);
        const forked = await forkFromPublishedShare({
          sourceProjectId: dep.projectId,
          targetOwnerToken: input.ownerToken,
          frozenFiles,
        });
        return { projectId: forked.id, name: forked.name };
      }),
  }),

  appData: router({
    summary: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        const grouped = await prisma.appRecord.groupBy({
          by: ['collection'],
          where: { projectId: input.projectId },
          _count: { id: true },
          orderBy: { collection: 'asc' },
        });
        const collections = grouped.map((g) => ({
          name: g.collection,
          count: g._count.id,
        }));
        const totalRecords = collections.reduce((acc, c) => acc + c.count, 0);
        return { collections, totalRecords };
      }),

    list: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          collection: z.string().min(1),
        }),
      )
      .query(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        if (!isValidCollectionName(input.collection)) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid collection name' });
        }
        const rows = await prisma.appRecord.findMany({
          where: { projectId: input.projectId, collection: input.collection },
          orderBy: { createdAt: 'desc' },
        });
        return rows.map((r) => ({
          id: r.id,
          collection: r.collection,
          data: parseJsonSafe<Record<string, unknown>>(r.dataJson, {}),
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        }));
      }),

    create: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          collection: z.string().min(1),
          data: z.record(z.string(), z.unknown()),
        }),
      )
      .mutation(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        if (!isValidCollectionName(input.collection)) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid collection name' });
        }
        const serialized = JSON.stringify(input.data);
        if (Buffer.byteLength(serialized, 'utf8') > APP_DATA_LIMITS.MAX_RECORD_BYTES) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Record exceeds 16KB limit' });
        }
        const count = await prisma.appRecord.count({ where: { projectId: input.projectId } });
        if (count >= APP_DATA_LIMITS.MAX_RECORDS_PER_PROJECT) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Project record limit (500) reached',
          });
        }
        const created = await prisma.appRecord.create({
          data: {
            projectId: input.projectId,
            collection: input.collection,
            dataJson: serialized,
          },
        });
        return {
          id: created.id,
          collection: created.collection,
          data: input.data,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        };
      }),

    remove: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          id: z.string().min(1),
        }),
      )
      .mutation(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        await prisma.appRecord.deleteMany({
          where: { id: input.id, projectId: input.projectId },
        });
        return { ok: true };
      }),

    clearCollection: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          collection: z.string().min(1),
        }),
      )
      .mutation(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        const res = await prisma.appRecord.deleteMany({
          where: { projectId: input.projectId, collection: input.collection },
        });
        return { deleted: res.count };
      }),

    sqliteSummary: publicProcedure
      .input(z.object({ projectId: z.string().min(1), ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        const project = await requireProjectReadAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return {
            supported: true,
            exists: false,
            dbFile: 'data/app.db',
            tables: [],
            totalRows: 0,
          };
        }
        return getProjectSqliteSummary(project.id);
      }),

    sqliteTableRows: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          table: z.string().min(1).max(64),
          limit: z.number().int().min(1).max(500).optional().default(200),
        }),
      )
      .query(async ({ input }) => {
        await requireProjectReadAccess(input.projectId, input.ownerToken);
        try {
          return listProjectSqliteRows(input.projectId, input.table, input.limit);
        } catch (err) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: err instanceof Error ? err.message : '读取项目 SQLite 数据失败',
          });
        }
      }),

    sqliteDeleteRow: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          table: z.string().min(1).max(64),
          rowId: z.number().int().positive(),
        }),
      )
      .mutation(async ({ input }) => {
        await requireProjectOwnerAccess(input.projectId, input.ownerToken);
        try {
          return deleteProjectSqliteRow(input.projectId, input.table, input.rowId);
        } catch (err) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: err instanceof Error ? err.message : '删除 SQLite 行失败',
          });
        }
      }),
  }),

  sandbox: router({
    status: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          includeStats: z.boolean().optional().default(true),
        }),
      )
      .query(async ({ input }) => {
        const project = await requireProjectReadAccess(input.projectId, input.ownerToken);
        const mode: SandboxMode = project.sandboxMode === 'container' ? 'container' : 'browser';
        const state = await sandboxManager
          .getProvider(mode)
          .getStatus(project.id, input.includeStats);
        return {
          ...state,
          projectName: project.name,
        };
      }),

    start: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
        }),
      )
      .mutation(async ({ input }) => {
        const project = await requireProjectOwnerAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return sandboxManager.browserProvider.getStatus(project.id);
        }
        const available = await sandboxManager.isContainerSandboxAvailable();
        if (!available) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: '云端运行空间引擎当前不可用',
          });
        }
        try {
          const files = parseFilesJson(project.filesJson);
          const state = await sandboxManager.dockerProvider.ensureRunning(
            project.id,
            files,
            project.ownerToken,
          );
          return { ...state, projectName: project.name };
        } catch (err) {
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: err instanceof Error ? err.message : '运行空间启动失败',
          });
        }
      }),

    pause: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
        }),
      )
      .mutation(async ({ input }) => {
        const project = await requireProjectOwnerAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return sandboxManager.browserProvider.getStatus(project.id);
        }
        const state = await sandboxManager.dockerProvider.pause(project.id);
        return { ...state, projectName: project.name };
      }),

    stop: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
        }),
      )
      .mutation(async ({ input }) => {
        const project = await requireProjectOwnerAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return sandboxManager.browserProvider.getStatus(project.id);
        }
        const state = await sandboxManager.dockerProvider.stop(project.id);
        return { ...state, projectName: project.name };
      }),

    restart: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
        }),
      )
      .mutation(async ({ input }) => {
        const project = await requireProjectOwnerAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return sandboxManager.browserProvider.getStatus(project.id);
        }
        const files = parseFilesJson(project.filesJson);
        const state = await sandboxManager.dockerProvider.restart(
          project.id,
          files,
          project.ownerToken,
        );
        return { ...state, projectName: project.name };
      }),

    destroy: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
        }),
      )
      .mutation(async ({ input }) => {
        const project = await requireProjectOwnerAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return sandboxManager.browserProvider.getStatus(project.id);
        }
        const state = await sandboxManager.dockerProvider.destroy(project.id, false);
        return { ...state, projectName: project.name };
      }),

    logs: publicProcedure
      .input(
        z.object({
          projectId: z.string().min(1),
          ownerToken: ownerTokenSchema,
          tail: z.number().int().min(10).max(500).optional().default(180),
        }),
      )
      .query(async ({ input }) => {
        const project = await requireProjectReadAccess(input.projectId, input.ownerToken);
        if (project.sandboxMode !== 'container') {
          return { logs: '', status: 'running' as const };
        }
        const [logs, state] = await Promise.all([
          sandboxManager.dockerProvider.getLogs(project.id, input.tail),
          sandboxManager.dockerProvider.getStatus(project.id, false),
        ]);
        return { logs, status: state.status };
      }),

    pool: publicProcedure
      .input(z.object({ ownerToken: ownerTokenSchema }))
      .query(async ({ input }) => {
        return sandboxManager.dockerProvider.getPoolSummary(input.ownerToken);
      }),

    prodStart: publicProcedure
      .input(z.object({ slug: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const dep = await prisma.deployment.findUnique({
          where: { slug: input.slug },
          include: {
            project: {
              select: { id: true, ownerToken: true, isExample: true },
            },
          },
        });
        if (!dep || dep.deployMode !== 'container') {
          throw new TRPCError({ code: 'NOT_FOUND', message: '未找到该线上应用' });
        }
        try {
          assertProjectOwnerAccess(dep.project, input.ownerToken, '无权限操作该线上应用');
        } catch (err) {
          throw toTrpcError(err);
        }
        if (dep.status === 'paused') {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: '该发布应用已暂停，请先在「发布管理」弹窗点击「恢复上线」。',
          });
        }
        return sandboxManager.dockerProvider.ensureProdRunning(
          dep.slug,
          dep.projectId,
          dep.project.ownerToken,
        );
      }),

    prodStop: publicProcedure
      .input(z.object({ slug: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const dep = await prisma.deployment.findUnique({
          where: { slug: input.slug },
          include: {
            project: {
              select: { id: true, ownerToken: true, isExample: true },
            },
          },
        });
        if (!dep || dep.deployMode !== 'container') {
          throw new TRPCError({ code: 'NOT_FOUND', message: '未找到该线上应用' });
        }
        try {
          assertProjectOwnerAccess(dep.project, input.ownerToken, '无权限操作该线上应用');
        } catch (err) {
          throw toTrpcError(err);
        }
        await sandboxManager.dockerProvider.stopProdContainer(input.slug);
        return { ok: true };
      }),

    prodDestroy: publicProcedure
      .input(z.object({ slug: z.string().min(1), ownerToken: ownerTokenSchema }))
      .mutation(async ({ input }) => {
        const dep = await prisma.deployment.findUnique({
          where: { slug: input.slug },
          include: {
            project: {
              select: { id: true, ownerToken: true, isExample: true },
            },
          },
        });
        if (!dep || dep.deployMode !== 'container') {
          throw new TRPCError({ code: 'NOT_FOUND', message: '未找到该线上应用' });
        }
        try {
          assertProjectOwnerAccess(dep.project, input.ownerToken, '无权限操作该线上应用');
        } catch (err) {
          throw toTrpcError(err);
        }
        await sandboxManager.dockerProvider.destroyProdContainer(input.slug, false);
        return { ok: true };
      }),
  }),
});

export type AppRouter = typeof appRouter;
