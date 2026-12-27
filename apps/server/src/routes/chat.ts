import { type SseEvent, chatRequestSchema } from '@atoms-demo/shared';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { runAgentTurn } from '../agent/orchestrator.js';
import { ForbiddenError, NotFoundError } from '../lib/auth.js';
import { chatRateLimiter } from '../middleware/rate-limit.js';
import { ensureWritableProject } from '../services/project-service.js';
import { migrateAttachmentsToProject } from '../services/upload-service.js';

export const chatRoutes = new Hono();

chatRoutes.post('/', chatRateLimiter, async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid chat request payload',
        details: parsed.error.flatten(),
      },
      400,
    );
  }

  let request = parsed.data;

  let targetProjectId = request.projectId;
  let forkedInfo: { fromProjectId: string; projectId: string; projectName: string } | null = null;

  try {
    const res = await ensureWritableProject(request.projectId, request.ownerToken);
    targetProjectId = res.project.id;
    if (res.forked && res.fromProjectId) {
      forkedInfo = {
        fromProjectId: res.fromProjectId,
        projectId: res.project.id,
        projectName: res.project.name,
      };
      if (request.attachments && request.attachments.length > 0) {
        const migrated = await migrateAttachmentsToProject(
          request.attachments,
          res.fromProjectId,
          res.project.id,
        );
        request = { ...request, attachments: migrated };
      }
    }
  } catch (err) {
    if (err instanceof ForbiddenError) {
      return c.json({ error: err.message }, 403);
    }
    if (err instanceof NotFoundError) {
      return c.json({ error: err.message }, 404);
    }
    return c.json({ error: err instanceof Error ? err.message : 'Unable to resolve project' }, 404);
  }

  c.header('Cache-Control', 'no-cache, no-transform');
  c.header('X-Accel-Buffering', 'no');

  return streamSSE(c, async (stream) => {
    const abortController = new AbortController();
    stream.onAbort(() => {
      abortController.abort(new Error('Client disconnected'));
    });

    const queue: SseEvent[] = [];
    let flushing = false;
    let closed = false;

    async function flushQueue() {
      if (flushing || closed) return;
      flushing = true;
      try {
        while (queue.length > 0 && !closed) {
          const ev = queue.shift()!;
          await stream.writeSSE({
            event: ev.type,
            data: JSON.stringify(ev),
          });
        }
      } catch {
        closed = true;
        abortController.abort(new Error('SSE stream write failed'));
      } finally {
        flushing = false;
      }
    }

    const emit = (ev: SseEvent) => {
      if (closed) return;
      queue.push(ev);
      void flushQueue();
    };

    if (forkedInfo) {
      emit({
        type: 'project_forked',
        fromProjectId: forkedInfo.fromProjectId,
        projectId: forkedInfo.projectId,
        projectName: forkedInfo.projectName,
      });
    }

    await runAgentTurn({
      projectId: targetProjectId,
      request,
      emit,
      signal: abortController.signal,
    });

    // Wait for any remaining queued events to flush cleanly
    while ((flushing || queue.length > 0) && !closed) {
      await new Promise((r) => setTimeout(r, 15));
    }
  });
});
