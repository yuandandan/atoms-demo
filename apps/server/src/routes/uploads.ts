import { UPLOAD_LIMITS } from '@atoms-demo/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { logError } from '../middleware/logger.js';
import {
  isAllowedImageMime,
  isValidProjectId,
  isValidUploadFilename,
  readUploadedImage,
  saveUploadedImage,
} from '../services/upload-service.js';

export const uploadRoutes = new Hono();

const jsonUploadSchema = z.object({
  projectId: z.string().min(1).max(64),
  name: z.string().max(255).optional(),
  mimeType: z.string().optional(),
  dataBase64: z.string().min(1),
});

function parseBase64Payload(
  raw: string,
  fallbackMime?: string,
): { buffer: Buffer; mimeType: string } {
  const dataUrlMatch = /^data:([^;]+);base64,(.+)$/s.exec(raw.trim());
  const mimeType = (dataUrlMatch ? dataUrlMatch[1] : fallbackMime || '').trim().toLowerCase();
  const base64Body = (dataUrlMatch ? dataUrlMatch[2] : raw).replace(/\s+/g, '');
  const buffer = Buffer.from(base64Body, 'base64');
  return { buffer, mimeType };
}

uploadRoutes.post('/', async (c) => {
  try {
    const contentType = (c.req.header('content-type') || '').toLowerCase();

    if (contentType.includes('multipart/form-data')) {
      const formData = await c.req.formData();
      const rawProjectId = formData.get('projectId');
      const projectId = typeof rawProjectId === 'string' ? rawProjectId.trim() : '';
      const file = formData.get('file');

      if (!projectId || !isValidProjectId(projectId)) {
        return c.json({ error: 'Invalid or missing projectId' }, 400);
      }
      if (!(file instanceof File)) {
        return c.json({ error: 'Missing image file field ("file")' }, 400);
      }

      const mimeType = file.type.toLowerCase();
      if (!isAllowedImageMime(mimeType)) {
        return c.json(
          {
            error: `仅支持 PNG、JPG、WebP、GIF 格式图片（收到：${mimeType || 'unknown'}）`,
          },
          400,
        );
      }

      if (file.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
        return c.json({ error: '单张图片不能超过 5MB' }, 413);
      }

      const arrayBuf = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const saved = await saveUploadedImage({
        projectId,
        buffer,
        mimeType,
        originalName: file.name,
      });

      return c.json(saved, 201);
    }

    if (contentType.includes('application/json')) {
      const rawBody = await c.req.json().catch(() => null);
      const parsed = jsonUploadSchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json(
          { error: 'Invalid JSON upload payload', details: parsed.error.flatten() },
          400,
        );
      }

      const { projectId, name, mimeType: declaredMime, dataBase64 } = parsed.data;
      if (!isValidProjectId(projectId)) {
        return c.json({ error: 'Invalid projectId' }, 400);
      }

      const { buffer, mimeType } = parseBase64Payload(dataBase64, declaredMime);
      if (!isAllowedImageMime(mimeType)) {
        return c.json(
          {
            error: `仅支持 PNG、JPG、WebP、GIF 格式图片（收到：${mimeType || 'unknown'}）`,
          },
          400,
        );
      }

      if (buffer.length > UPLOAD_LIMITS.MAX_FILE_BYTES) {
        return c.json({ error: '单张图片不能超过 5MB' }, 413);
      }

      const saved = await saveUploadedImage({
        projectId,
        buffer,
        mimeType,
        originalName: name,
      });

      return c.json(saved, 201);
    }

    return c.json(
      { error: 'Unsupported Content-Type. Use multipart/form-data or application/json.' },
      415,
    );
  } catch (err) {
    logError('upload_image_failed', err);
    return c.json({ error: err instanceof Error ? err.message : 'Image upload failed' }, 400);
  }
});

uploadRoutes.get('/:projectId/:filename', async (c) => {
  const projectId = c.req.param('projectId');
  const filename = c.req.param('filename');

  if (!isValidProjectId(projectId) || !isValidUploadFilename(filename)) {
    return c.json({ error: 'Invalid upload path' }, 400);
  }

  const loaded = await readUploadedImage(projectId, filename);
  if (!loaded) {
    return c.json({ error: 'Uploaded image not found' }, 404);
  }

  return new Response(new Uint8Array(loaded.buffer), {
    status: 200,
    headers: {
      'Content-Type': loaded.mimeType,
      'Content-Length': String(loaded.buffer.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Access-Control-Allow-Origin': '*',
    },
  });
});
