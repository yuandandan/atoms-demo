import { describe, expect, it } from 'vitest';
import {
  ForbiddenError,
  SYSTEM_OWNER_TOKEN,
  assertProjectOwnerAccess,
  assertProjectReadAccess,
  extractOwnerTokenFromNodeHeaders,
  isValidExternalOwnerToken,
  parseCookieValue,
} from '../apps/server/src/lib/auth.js';

describe('multi-tenant ownerToken authentication & isolation', () => {
  it('validates external owner tokens and blocks reserved system token', () => {
    expect(isValidExternalOwnerToken('usr_abc12345')).toBe(true);
    expect(isValidExternalOwnerToken(SYSTEM_OWNER_TOKEN)).toBe(false);
    expect(isValidExternalOwnerToken('abc')).toBe(false);
    expect(isValidExternalOwnerToken('usr with spaces')).toBe(false);
    expect(isValidExternalOwnerToken(null)).toBe(false);
  });

  it('enforces read access: examples are public, private projects require matching ownerToken', () => {
    const exampleProj = { isExample: true, ownerToken: SYSTEM_OWNER_TOKEN };
    const privateProj = { isExample: false, ownerToken: 'usr_owner_a' };

    expect(() => assertProjectReadAccess(exampleProj, 'usr_owner_b')).not.toThrow();
    expect(() => assertProjectReadAccess(privateProj, 'usr_owner_a')).not.toThrow();
    expect(() => assertProjectReadAccess(privateProj, 'usr_owner_b')).toThrow(ForbiddenError);
    expect(() => assertProjectReadAccess(privateProj, SYSTEM_OWNER_TOKEN)).toThrow(ForbiddenError);
    expect(() => assertProjectReadAccess(privateProj, null)).toThrow(ForbiddenError);
  });

  it('enforces strict write access: denies mutating examples and foreign projects', () => {
    const exampleProj = { isExample: true, ownerToken: SYSTEM_OWNER_TOKEN };
    const privateProj = { isExample: false, ownerToken: 'usr_owner_a' };

    expect(() => assertProjectOwnerAccess(privateProj, 'usr_owner_a')).not.toThrow();
    expect(() => assertProjectOwnerAccess(privateProj, 'usr_owner_b')).toThrow(ForbiddenError);
    expect(() => assertProjectOwnerAccess(exampleProj, SYSTEM_OWNER_TOKEN)).toThrow(ForbiddenError);
    expect(() => assertProjectOwnerAccess(exampleProj, 'usr_owner_a')).toThrow(ForbiddenError);
  });

  it('extracts ownerToken from headers with cookie fallback and URL decoding', () => {
    expect(
      extractOwnerTokenFromNodeHeaders({
        'x-atoms-owner-token': 'usr_header_token',
        cookie: 'atoms_owner_token=usr_cookie_token',
      }),
    ).toBe('usr_header_token');

    expect(
      extractOwnerTokenFromNodeHeaders({
        cookie: 'foo=bar; atoms_owner_token=usr_cookie_123%5Fok; baz=1',
      }),
    ).toBe('usr_cookie_123_ok');

    expect(parseCookieValue('atoms_owner_token=usr_test_1', 'atoms_owner_token')).toBe(
      'usr_test_1',
    );
    expect(
      extractOwnerTokenFromNodeHeaders({ cookie: `atoms_owner_token=${SYSTEM_OWNER_TOKEN}` }),
    ).toBeNull();
  });
});
