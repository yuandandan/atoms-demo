const OWNER_TOKEN_KEY = 'atoms_demo_owner_token';
export const OWNER_TOKEN_COOKIE = 'atoms_owner_token';
export const OWNER_TOKEN_HEADER = 'x-atoms-owner-token';

function generateToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `usr_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function syncOwnerTokenCookie(token: string): void {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = `${OWNER_TOKEN_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=31536000; SameSite=Lax`;
  } catch {
    // ignore restricted cookie contexts
  }
}

export function getOwnerToken(): string {
  try {
    const existing = localStorage.getItem(OWNER_TOKEN_KEY);
    if (existing && existing.length >= 8) {
      syncOwnerTokenCookie(existing);
      return existing;
    }
    const created = generateToken();
    localStorage.setItem(OWNER_TOKEN_KEY, created);
    syncOwnerTokenCookie(created);
    return created;
  } catch {
    const fallback = 'usr_ephemeral_session';
    syncOwnerTokenCookie(fallback);
    return fallback;
  }
}

export function getOwnerTokenHeaders(): Record<string, string> {
  return {
    [OWNER_TOKEN_HEADER]: getOwnerToken(),
  };
}
