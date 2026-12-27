import { APP_DATA_LIMITS, isValidCollectionName } from '@atoms-demo/shared';
import { type Context, Hono } from 'hono';
import { parseJsonSafe, prisma } from '../db.js';
import { extractOwnerTokenFromHono } from '../lib/auth.js';

export const appDataRoutes = new Hono();

async function verifyAppDataAccess(c: Context, projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      ownerToken: true,
      isExample: true,
      deployment: {
        select: { status: true, deployMode: true },
      },
    },
  });
  if (!project) {
    return c.json({ error: 'Project not found' }, 404);
  }

  const ownerToken = extractOwnerTokenFromHono(c);
  const isOwner = ownerToken !== null && project.ownerToken === ownerToken;
  const isLiveSnapshotShare =
    project.deployment?.status === 'live' && project.deployment?.deployMode === 'snapshot';

  if (project.isExample || isOwner || isLiveSnapshotShare) {
    return null;
  }

  return c.json({ error: '无权限访问该项目数据' }, 403);
}

appDataRoutes.get('/:projectId/:collection', async (c) => {
  const { projectId, collection } = c.req.param();
  if (!isValidCollectionName(collection)) {
    return c.json({ error: 'Invalid collection name' }, 400);
  }

  const denied = await verifyAppDataAccess(c, projectId);
  if (denied) return denied;

  const rows = await prisma.appRecord.findMany({
    where: { projectId, collection },
    orderBy: { createdAt: 'desc' },
  });

  return c.json({
    records: rows.map((r) => ({
      id: r.id,
      collection: r.collection,
      data: parseJsonSafe<Record<string, unknown>>(r.dataJson, {}),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  });
});

appDataRoutes.post('/:projectId/:collection', async (c) => {
  const { projectId, collection } = c.req.param();
  if (!isValidCollectionName(collection)) {
    return c.json({ error: 'Invalid collection name' }, 400);
  }

  const denied = await verifyAppDataAccess(c, projectId);
  if (denied) return denied;

  const body = await c.req.json().catch(() => null);
  const payload = body && typeof body === 'object' && 'data' in body ? body.data : body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return c.json({ error: 'Request body must be a JSON object' }, 400);
  }

  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, 'utf8') > APP_DATA_LIMITS.MAX_RECORD_BYTES) {
    return c.json({ error: 'Record exceeds 16KB limit' }, 413);
  }

  const totalCount = await prisma.appRecord.count({ where: { projectId } });
  if (totalCount >= APP_DATA_LIMITS.MAX_RECORDS_PER_PROJECT) {
    return c.json(
      { error: `Project record limit (${APP_DATA_LIMITS.MAX_RECORDS_PER_PROJECT}) reached` },
      429,
    );
  }

  const created = await prisma.appRecord.create({
    data: {
      projectId,
      collection,
      dataJson: serialized,
    },
  });

  return c.json(
    {
      record: {
        id: created.id,
        collection: created.collection,
        data: payload,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    },
    201,
  );
});

appDataRoutes.patch('/:projectId/:collection/:id', async (c) => {
  const { projectId, collection, id } = c.req.param();
  if (!isValidCollectionName(collection)) {
    return c.json({ error: 'Invalid collection name' }, 400);
  }

  const denied = await verifyAppDataAccess(c, projectId);
  if (denied) return denied;

  const existing = await prisma.appRecord.findFirst({
    where: { id, projectId, collection },
  });
  if (!existing) {
    return c.json({ error: 'Record not found' }, 404);
  }

  const body = await c.req.json().catch(() => null);
  const patch = body && typeof body === 'object' && 'data' in body ? body.data : body;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return c.json({ error: 'Patch body must be a JSON object' }, 400);
  }

  const currentData = parseJsonSafe<Record<string, unknown>>(existing.dataJson, {});
  const merged = { ...currentData, ...(patch as Record<string, unknown>) };
  const serialized = JSON.stringify(merged);
  if (Buffer.byteLength(serialized, 'utf8') > APP_DATA_LIMITS.MAX_RECORD_BYTES) {
    return c.json({ error: 'Record exceeds 16KB limit' }, 413);
  }

  const updated = await prisma.appRecord.update({
    where: { id: existing.id },
    data: { dataJson: serialized },
  });

  return c.json({
    record: {
      id: updated.id,
      collection: updated.collection,
      data: merged,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    },
  });
});

appDataRoutes.delete('/:projectId/:collection/:id', async (c) => {
  const { projectId, collection, id } = c.req.param();
  if (!isValidCollectionName(collection)) {
    return c.json({ error: 'Invalid collection name' }, 400);
  }

  const denied = await verifyAppDataAccess(c, projectId);
  if (denied) return denied;

  await prisma.appRecord.deleteMany({
    where: { id, projectId, collection },
  });
  return c.json({ ok: true });
});

appDataRoutes.delete('/:projectId/:collection', async (c) => {
  const { projectId, collection } = c.req.param();
  if (!isValidCollectionName(collection)) {
    return c.json({ error: 'Invalid collection name' }, 400);
  }

  const denied = await verifyAppDataAccess(c, projectId);
  if (denied) return denied;

  const res = await prisma.appRecord.deleteMany({
    where: { projectId, collection },
  });
  return c.json({ ok: true, deleted: res.count });
});
