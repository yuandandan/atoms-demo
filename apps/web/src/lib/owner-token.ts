const OWNER_TOKEN_KEY = 'atoms_demo_owner_token';

function generateToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `usr_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getOwnerToken(): string {
  try {
    const existing = localStorage.getItem(OWNER_TOKEN_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const created = generateToken();
    localStorage.setItem(OWNER_TOKEN_KEY, created);
    return created;
  } catch {
    return 'usr_ephemeral_session';
  }
}
