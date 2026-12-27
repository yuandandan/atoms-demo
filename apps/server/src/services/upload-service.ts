import fs from 'node:fs/promises';
import path from 'node:path';
import { type AllowedImageMimeType, type ChatAttachment, UPLOAD_LIMITS } from '@atoms-demo/shared';
import { nanoid } from 'nanoid';
import { env } from '../config.js';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9_-]{1,80}\.(png|jpg|jpeg|webp|gif)$/;
const UPLOAD_URL_RE =
  /^\/api\/uploads\/([a-zA-Z0-9_-]{1,64})\/([a-zA-Z0-9_-]{1,80}\.(png|jpg|jpeg|webp|gif))$/;

const MIME_TO_EXT: Record<AllowedImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const EXT_TO_MIME: Record<string, AllowedImageMimeType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export function isAllowedImageMime(mime: string): mime is AllowedImageMimeType {
  return (UPLOAD_LIMITS.ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}

export function isValidProjectId(projectId: string): boolean {
  return SAFE_PROJECT_ID_RE.test(projectId);
}

export function isValidUploadFilename(filename: string): boolean {
  return SAFE_FILENAME_RE.test(filename);
}

export function getMimeFromFilename(filename: string): AllowedImageMimeType | null {
  const ext = path.extname(filename).slice(1).toLowerCase();
  return EXT_TO_MIME[ext] ?? null;
}

function resolveSafeUploadPath(projectId: string, filename: string): string | null {
  if (!isValidProjectId(projectId) || !isValidUploadFilename(filename)) {
    return null;
  }
  const baseDir = path.resolve(env.uploadsDir);
  const resolved = path.resolve(baseDir, projectId, filename);
  if (!resolved.startsWith(`${baseDir}${path.sep}`)) {
    return null;
  }
  return resolved;
}

function sanitizeDisplayName(rawName: string | undefined, ext: string): string {
  const trimmed = (rawName ?? '').trim().replace(/[/\\:*?"<>|\r\n\t]+/g, '_');
  if (!trimmed) return `image.${ext}`;
  return trimmed.slice(0, 120);
}

export async function saveUploadedImage(params: {
  projectId: string;
  buffer: Buffer;
  mimeType: string;
  originalName?: string;
}): Promise<ChatAttachment> {
  const { projectId, buffer, mimeType, originalName } = params;

  if (!isValidProjectId(projectId)) {
    throw new Error('Invalid projectId for upload');
  }
  if (!isAllowedImageMime(mimeType)) {
    throw new Error(
      `Unsupported image type "${mimeType}". Allowed: ${UPLOAD_LIMITS.ALLOWED_MIME_TYPES.join(', ')}`,
    );
  }
  if (buffer.length === 0) {
    throw new Error('Uploaded image file is empty');
  }
  if (buffer.length > UPLOAD_LIMITS.MAX_FILE_BYTES) {
    throw new Error(
      `Image exceeds maximum size of ${UPLOAD_LIMITS.MAX_FILE_BYTES / (1024 * 1024)}MB`,
    );
  }

  const ext = MIME_TO_EXT[mimeType];
  const id = `img_${nanoid(12)}`;
  const filename = `${id}.${ext}`;
  const fullPath = resolveSafeUploadPath(projectId, filename);
  if (!fullPath) {
    throw new Error('Unable to resolve safe upload path');
  }

  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);

  return {
    id,
    url: `/api/uploads/${projectId}/${filename}`,
    name: sanitizeDisplayName(originalName, ext),
    mimeType,
    size: buffer.length,
  };
}

export async function readUploadedImage(
  projectId: string,
  filename: string,
): Promise<{ buffer: Buffer; mimeType: AllowedImageMimeType } | null> {
  const fullPath = resolveSafeUploadPath(projectId, filename);
  if (!fullPath) return null;
  const mimeType = getMimeFromFilename(filename);
  if (!mimeType) return null;

  try {
    const buffer = await fs.readFile(fullPath);
    return { buffer, mimeType };
  } catch {
    return null;
  }
}

export async function readUploadedImageByUrl(url: string): Promise<{
  buffer: Buffer;
  mimeType: AllowedImageMimeType;
  projectId: string;
  filename: string;
} | null> {
  const match = UPLOAD_URL_RE.exec(url.trim());
  if (!match) return null;
  const projectId = match[1]!;
  const filename = match[2]!;
  const loaded = await readUploadedImage(projectId, filename);
  if (!loaded) return null;
  return { ...loaded, projectId, filename };
}

/**
 * Copies uploaded files belonging to `fromProjectId` into `toProjectId` when a project is forked,
 * and returns a helper to rewrite attachment URLs from the source project to the forked project.
 */
export async function copyProjectUploads(
  fromProjectId: string,
  toProjectId: string,
): Promise<void> {
  if (!isValidProjectId(fromProjectId) || !isValidProjectId(toProjectId)) return;
  if (fromProjectId === toProjectId) return;

  const baseDir = path.resolve(env.uploadsDir);
  const srcDir = path.resolve(baseDir, fromProjectId);
  const dstDir = path.resolve(baseDir, toProjectId);
  if (!srcDir.startsWith(`${baseDir}${path.sep}`) || !dstDir.startsWith(`${baseDir}${path.sep}`)) {
    return;
  }

  try {
    const entries = await fs.readdir(srcDir, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile() && isValidUploadFilename(e.name));
    if (files.length === 0) return;

    await fs.mkdir(dstDir, { recursive: true });
    for (const file of files) {
      const srcPath = path.join(srcDir, file.name);
      const dstPath = path.join(dstDir, file.name);
      await fs.copyFile(srcPath, dstPath).catch(() => {});
    }
  } catch {
    // Source upload directory may not exist; nothing to copy
  }
}

/**
 * Copies specific attachments uploaded under `fromProjectId` into `toProjectId`
 * and returns updated attachment metadata pointing to `toProjectId`.
 */
export async function migrateAttachmentsToProject(
  attachments: ChatAttachment[],
  fromProjectId: string,
  toProjectId: string,
): Promise<ChatAttachment[]> {
  if (attachments.length === 0 || fromProjectId === toProjectId) return attachments;
  if (!isValidProjectId(fromProjectId) || !isValidProjectId(toProjectId)) return attachments;

  const migrated: ChatAttachment[] = [];
  for (const att of attachments) {
    const match = UPLOAD_URL_RE.exec(att.url);
    if (!match || match[1] !== fromProjectId) {
      migrated.push(att);
      continue;
    }
    const filename = match[2]!;
    const srcPath = resolveSafeUploadPath(fromProjectId, filename);
    const dstPath = resolveSafeUploadPath(toProjectId, filename);
    if (!srcPath || !dstPath) {
      migrated.push(att);
      continue;
    }
    try {
      await fs.mkdir(path.dirname(dstPath), { recursive: true });
      await fs.copyFile(srcPath, dstPath);
      migrated.push({
        ...att,
        url: `/api/uploads/${toProjectId}/${filename}`,
      });
    } catch {
      // Fall back to original URL if file copy fails
      migrated.push(att);
    }
  }
  return migrated;
}

/**
 * Copies ONLY uploaded files explicitly referenced inside `filesJson` from `fromProjectId`
 * into `toProjectId` (used when forking from a public share link so unreferenced private
 * chat attachments are never copied).
 */
export async function copyReferencedProjectUploads(
  fromProjectId: string,
  toProjectId: string,
  filesJson: string,
): Promise<void> {
  if (!isValidProjectId(fromProjectId) || !isValidProjectId(toProjectId)) return;
  if (fromProjectId === toProjectId) return;

  const escapedFrom = fromProjectId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const refRe = new RegExp(
    `/api/uploads/${escapedFrom}/([a-zA-Z0-9_-]{1,80}\\.(?:png|jpg|jpeg|webp|gif))`,
    'g',
  );
  const filenames = new Set<string>();
  for (const match of filesJson.matchAll(refRe)) {
    const filename = match[1];
    if (filename && isValidUploadFilename(filename)) {
      filenames.add(filename);
    }
  }
  if (filenames.size === 0) return;

  for (const filename of filenames) {
    const srcPath = resolveSafeUploadPath(fromProjectId, filename);
    const dstPath = resolveSafeUploadPath(toProjectId, filename);
    if (!srcPath || !dstPath) continue;
    try {
      await fs.mkdir(path.dirname(dstPath), { recursive: true });
      await fs.copyFile(srcPath, dstPath);
    } catch {
      // ignore missing individual file
    }
  }
}

export function rewriteAttachmentUrlsForFork(
  attachmentsJson: string | null,
  fromProjectId: string,
  toProjectId: string,
): string | null {
  if (!attachmentsJson || fromProjectId === toProjectId) return attachmentsJson;
  const prefix = `/api/uploads/${fromProjectId}/`;
  const nextPrefix = `/api/uploads/${toProjectId}/`;
  if (!attachmentsJson.includes(prefix)) return attachmentsJson;
  return attachmentsJson.split(prefix).join(nextPrefix);
}
