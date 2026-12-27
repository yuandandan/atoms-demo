import { type ChatAttachment, UPLOAD_LIMITS } from '@atoms-demo/shared';
import { getOwnerToken, getOwnerTokenHeaders } from './owner-token';

const ALLOWED_SET = new Set<string>(UPLOAD_LIMITS.ALLOWED_MIME_TYPES);

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_SET.has(file.type.toLowerCase())) {
    return `不支持的文件类型「${file.name || file.type || '未知'}」，仅支持 PNG、JPG、WebP、GIF`;
  }
  if (file.size === 0) {
    return `图片文件「${file.name}」为空`;
  }
  if (file.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
    return `图片「${file.name}」超过 5MB 大小限制`;
  }
  return null;
}

export async function uploadImageFile(projectId: string, file: File): Promise<ChatAttachment> {
  const validationError = validateImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const formData = new FormData();
  formData.append('projectId', projectId);
  formData.append('ownerToken', getOwnerToken());
  formData.append('file', file, file.name || 'image.png');

  const response = await fetch('/api/uploads', {
    method: 'POST',
    headers: getOwnerTokenHeaders(),
    body: formData,
  });

  const payload = (await response.json().catch(() => null)) as
    | (ChatAttachment & { error?: string })
    | { error?: string }
    | null;

  if (!response.ok || !payload || !('url' in payload)) {
    throw new Error(
      (payload && 'error' in payload && payload.error) || `图片上传失败 (${response.status})`,
    );
  }

  return payload;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
