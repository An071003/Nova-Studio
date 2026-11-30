import { ERROR_CODES } from '@nova/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService, hashRefreshToken } from './auth.service';

describe('AuthService (unit)', () => {
  it('produces deterministic sha256 hex digest distinct from raw token', () => {
    const raw = 'sample-refresh-token-value';
    const digest1 = hashRefreshToken(raw);
    const digest2 = hashRefreshToken(raw);
    expect(digest1).toBe(digest2);
    expect(digest1).toHaveLength(64);
    expect(digest1).not.toBe(raw);
  });

  it('resets password, marks token used, revokes all active refresh tokens, and rejects expired tokens', async () => {
    const rawToken = 'valid-reset-token-1234567890';
    const userUpdate = vi.fn().mockResolvedValue({});
    const tokenUpdate = vi.fn().mockResolvedValue({});
    const refreshRevoke = vi.fn().mockResolvedValue({ count: 2 });
    const findUnique = vi.fn();

    const prisma = {
      passwordResetToken: { findUnique },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) =>
        cb({
          user: { update: userUpdate },
          passwordResetToken: { update: tokenUpdate },
          refreshToken: { updateMany: refreshRevoke },
        }),
      ),
    } as unknown as PrismaService;

    const service = new AuthService(prisma);

    findUnique.mockResolvedValueOnce({
      id: 'prt-1',
      userId: 'u-1',
      tokenHash: hashRefreshToken(rawToken),
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });

    await expect(
      service.resetPassword({ token: rawToken, newPassword: 'NewStrongPassword1!' }),
    ).resolves.toEqual({ ok: true });
    expect(userUpdate).toHaveBeenCalledTimes(1);
    expect(tokenUpdate).toHaveBeenCalledTimes(1);
    expect(refreshRevoke).toHaveBeenCalledTimes(1);

    // Expired token rejected
    findUnique.mockResolvedValueOnce({
      id: 'prt-2',
      userId: 'u-1',
      tokenHash: hashRefreshToken(rawToken),
      expiresAt: new Date(Date.now() - 1000),
      usedAt: null,
    });
    await expect(
      service.resetPassword({ token: rawToken, newPassword: 'NewStrongPassword1!' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });
  });

  it('builds and verifies signed OAuth state with PKCE and rejects mismatched state', () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
    try {
      const service = new AuthService({} as PrismaService);
      expect(service.getEnabledOAuthProviders().google).toBe(true);
      const { redirectUrl, stateToken } = service.buildOAuthAuthorizationUrl('google');
      expect(redirectUrl).toContain('accounts.google.com');
      expect(redirectUrl).toContain('code_challenge_method=S256');

      const verified = service.verifyOAuthState('google', stateToken, stateToken);
      expect(verified.codeVerifier.length).toBeGreaterThan(20);

      expect(() => service.verifyOAuthState('google', stateToken, 'tampered')).toThrow();
      expect(() => service.verifyOAuthState('github', stateToken, stateToken)).toThrow();
    } finally {
      if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    }
  });
});
