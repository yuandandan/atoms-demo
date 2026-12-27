import type { ReasoningEffort } from '@atoms-demo/shared';

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds} 秒`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
}

export function formatLiveElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe < 60) {
    return `${safe} 秒`;
  }
  const minutes = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs === 0 ? `${minutes} 分` : `${minutes} 分 ${secs} 秒`;
}

export function formatStepDuration(ms?: number): string | null {
  if (ms === undefined || ms === null || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = pad2(d.getHours());
  const minutes = pad2(d.getMinutes());
  return `${month}月${day}日 ${hours}:${minutes}`;
}

export function formatFullTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatTokenCount(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe < 1000) return String(safe);
  if (safe >= 100_000) return `${Math.round(safe / 1000)}k`;
  const k = safe / 1000;
  return `${k.toFixed(1).replace(/\.0$/, '')}k`;
}

export function formatReasoningEffortLabel(effort: ReasoningEffort): string {
  switch (effort) {
    case 'none':
      return '极速直出';
    case 'low':
      return '快速响应';
    case 'medium':
      return '均衡模式';
    case 'high':
      return '深度思考';
  }
}
