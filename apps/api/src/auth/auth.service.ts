import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  NovaError,
  type AuthProvidersResponse,
  type AuthResponse,
  type ForgotPasswordDto,
  type LoginDto,
  type MeResponse,
  type OAuthProvider,
  type RegisterDto,
  type ResetPasswordDto,
  type Role,
  type UserSummary,
} from '@nova/shared';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { getApiEnv } from '../common/env';
import { PrismaService } from '../prisma/prisma.service';
import { sendSmtpMail } from './smtp-mailer';

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const OAUTH_STATE_TTL_SECONDS = 5 * 60;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const REFRESH_COOKIE_NAME = 'nova_refresh';
export const OAUTH_STATE_COOKIE_NAME = 'nova_oauth_state';

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private signAccessToken(user: UserSummary): string {
    const env = getApiEnv();
    return jwt.sign(
      {
        sub: user.id,
        email: user.email,
        name: user.name,
        type: 'access',
      },
      env.jwtAccessSecret,
      { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    );
  }

  private async issueRefreshToken(userId: string, familyId: string): Promise<string> {
    const rawToken = randomBytes(48).toString('base64url');
    const tokenHash = hashRefreshToken(rawToken);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash,
        expiresAt,
      },
    });
    return rawToken;
  }

  async register(dto: RegisterDto): Promise<{ response: AuthResponse; refreshToken: string }> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new NovaError(ERROR_CODES.CONFLICT, 'Email already registered');
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const created = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        passwordHash,
      },
    });

    const user: UserSummary = {
      id: created.id,
      email: created.email,
      name: created.name,
      avatarUrl: created.avatarUrl,
    };
    const accessToken = this.signAccessToken(user);
    const refreshToken = await this.issueRefreshToken(user.id, randomUUID());
    return { response: { user, accessToken }, refreshToken };
  }

  async login(dto: LoginDto): Promise<{ response: AuthResponse; refreshToken: string }> {
    const found = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!found || !found.passwordHash) {
      throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Invalid email or password');
    }

    const valid = await argon2.verify(found.passwordHash, dto.password);
    if (!valid) {
      throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Invalid email or password');
    }

    const user: UserSummary = {
      id: found.id,
      email: found.email,
      name: found.name,
      avatarUrl: found.avatarUrl,
    };
    const accessToken = this.signAccessToken(user);
    const refreshToken = await this.issueRefreshToken(user.id, randomUUID());
    return { response: { user, accessToken }, refreshToken };
  }

  async refresh(rawToken: string | undefined): Promise<{ accessToken: string; refreshToken: string }> {
    if (!rawToken) {
      throw new NovaError(ERROR_CODES.AUTH_TOKEN_EXPIRED, 'Missing refresh token');
    }

    const tokenHash = hashRefreshToken(rawToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new NovaError(ERROR_CODES.AUTH_TOKEN_EXPIRED, 'Invalid refresh token');
    }

    if (existing.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new NovaError(ERROR_CODES.AUTH_TOKEN_EXPIRED, 'Refresh token reuse detected');
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new NovaError(ERROR_CODES.AUTH_TOKEN_EXPIRED, 'Refresh token expired');
    }

    const nextRawToken = randomBytes(48).toString('base64url');
    const nextTokenHash = hashRefreshToken(nextRawToken);
    const nextExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const rotated = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (updated.count !== 1) {
        await tx.refreshToken.updateMany({
          where: { familyId: existing.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        return false;
      }

      await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
        },
      });
      return true;
    });

    if (!rotated) {
      throw new NovaError(ERROR_CODES.AUTH_TOKEN_EXPIRED, 'Refresh token reuse detected');
    }

    const accessToken = this.signAccessToken({
      id: existing.user.id,
      email: existing.user.email,
      name: existing.user.name,
      avatarUrl: existing.user.avatarUrl,
    });
    return { accessToken, refreshToken: nextRawToken };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashRefreshToken(rawToken);
    const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!existing) return;
    await this.prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async getMe(userId: string): Promise<MeResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          include: { workspace: true },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });
    if (!user) {
      throw new NovaError(ERROR_CODES.AUTH_TOKEN_EXPIRED, 'User not found', undefined, 401);
    }

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
      },
      workspaces: user.memberships.map((m) => ({
        id: m.workspace.id,
        name: m.workspace.name,
        slug: m.workspace.slug,
        role: m.role as Role,
      })),
    };
  }

  getEnabledOAuthProviders(): AuthProvidersResponse {
    const env = getApiEnv();
    return {
      google: Boolean(env.googleClientId && env.googleClientSecret),
      github: Boolean(env.githubClientId && env.githubClientSecret),
    };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true, email: true, name: true },
    });
    if (!user) {
      // Never disclose whether an email is registered
      return { ok: true };
    }

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = hashRefreshToken(rawToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });

    const env = getApiEnv();
    const resetUrl = `${env.webUrl.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await sendSmtpMail({
      host: env.smtpHost,
      port: env.smtpPort,
      from: env.smtpFrom,
      to: user.email,
      subject: 'Reset your NOVA STUDIO password',
      text: `Hi ${user.name},\n\nReset your password using the link below (valid for 30 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    }).catch(() => {
      // Non-fatal if SMTP relay is unreachable in unit/dev mode
    });

    return { ok: true };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ ok: true }> {
    const tokenHash = hashRefreshToken(dto.token);
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });
    if (!record || record.usedAt !== null || record.expiresAt.getTime() <= Date.now()) {
      throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Reset token is invalid or expired');
    }

    const nextHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash: nextHash },
      });
      await tx.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: now },
      });
      // Revoke all active refresh sessions after password reset
      await tx.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    return { ok: true };
  }

  buildOAuthAuthorizationUrl(provider: OAuthProvider): {
    redirectUrl: string;
    stateToken: string;
  } {
    const env = getApiEnv();
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const nonce = randomUUID();
    const stateToken = jwt.sign(
      { provider, codeVerifier, nonce, type: 'oauth-state' },
      env.jwtAccessSecret,
      { algorithm: 'HS256', expiresIn: OAUTH_STATE_TTL_SECONDS },
    );
    const callbackUrl = `${env.apiUrl.replace(/\/+$/, '')}/api/v1/auth/oauth/${provider}/callback`;

    if (provider === 'google') {
      if (!env.googleClientId || !env.googleClientSecret) {
        throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Google OAuth is not configured');
      }
      const params = new URLSearchParams({
        client_id: env.googleClientId,
        redirect_uri: callbackUrl,
        response_type: 'code',
        scope: 'openid email profile',
        state: stateToken,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });
      return {
        redirectUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
        stateToken,
      };
    }

    if (!env.githubClientId || !env.githubClientSecret) {
      throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'GitHub OAuth is not configured');
    }
    const params = new URLSearchParams({
      client_id: env.githubClientId,
      redirect_uri: callbackUrl,
      scope: 'read:user user:email',
      state: stateToken,
    });
    return {
      redirectUrl: `https://github.com/login/oauth/authorize?${params.toString()}`,
      stateToken,
    };
  }

  verifyOAuthState(
    provider: OAuthProvider,
    queryState: string | undefined,
    cookieState: string | undefined,
  ): { codeVerifier: string } {
    if (!queryState || !cookieState || queryState !== cookieState) {
      throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Invalid OAuth state');
    }
    try {
      const decoded = jwt.verify(queryState, getApiEnv().jwtAccessSecret, {
        algorithms: ['HS256'],
      }) as { provider?: string; codeVerifier?: string; type?: string };
      if (
        decoded.type !== 'oauth-state' ||
        decoded.provider !== provider ||
        typeof decoded.codeVerifier !== 'string'
      ) {
        throw new Error('Malformed state');
      }
      return { codeVerifier: decoded.codeVerifier };
    } catch {
      throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Expired or invalid OAuth state');
    }
  }

  async completeOAuthLogin(
    provider: OAuthProvider,
    code: string,
    codeVerifier: string,
  ): Promise<{ refreshToken: string }> {
    const env = getApiEnv();
    const callbackUrl = `${env.apiUrl.replace(/\/+$/, '')}/api/v1/auth/oauth/${provider}/callback`;

    let profile: { providerAccountId: string; email: string; name: string; avatarUrl: string | null };
    if (provider === 'google') {
      if (!env.googleClientId || !env.googleClientSecret) {
        throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Google OAuth is not configured');
      }
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: env.googleClientId,
          client_secret: env.googleClientSecret,
          code,
          code_verifier: codeVerifier,
          grant_type: 'authorization_code',
          redirect_uri: callbackUrl,
        }),
      });
      if (!tokenRes.ok) {
        throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'OAuth token exchange failed');
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token ?? ''}` },
      });
      if (!userRes.ok) {
        throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Failed to fetch Google profile');
      }
      const info = (await userRes.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
      };
      if (!info.sub || !info.email) {
        throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Google account missing email');
      }
      profile = {
        providerAccountId: info.sub,
        email: info.email.toLowerCase(),
        name: info.name || info.email.split('@')[0] || 'Designer',
        avatarUrl: info.picture ?? null,
      };
    } else {
      if (!env.githubClientId || !env.githubClientSecret) {
        throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'GitHub OAuth is not configured');
      }
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: env.githubClientId,
          client_secret: env.githubClientSecret,
          code,
          redirect_uri: callbackUrl,
        }),
      });
      if (!tokenRes.ok) {
        throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'GitHub token exchange failed');
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      const headers = {
        Authorization: `Bearer ${tokenJson.access_token ?? ''}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'NOVA-STUDIO',
      };
      const [userRes, emailsRes] = await Promise.all([
        fetch('https://api.github.com/user', { headers }),
        fetch('https://api.github.com/user/emails', { headers }),
      ]);
      if (!userRes.ok) {
        throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'Failed to fetch GitHub profile');
      }
      const ghUser = (await userRes.json()) as {
        id?: number;
        login?: string;
        name?: string;
        email?: string | null;
        avatar_url?: string;
      };
      let resolvedEmail = ghUser.email ?? null;
      if (!resolvedEmail && emailsRes.ok) {
        const list = (await emailsRes.json()) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>;
        resolvedEmail =
          list.find((e) => e.primary && e.verified)?.email ??
          list.find((e) => e.verified)?.email ??
          null;
      }
      if (!ghUser.id || !resolvedEmail) {
        throw new NovaError(ERROR_CODES.AUTH_INVALID_CREDENTIALS, 'GitHub account missing verified email');
      }
      profile = {
        providerAccountId: String(ghUser.id),
        email: resolvedEmail.toLowerCase(),
        name: ghUser.name || ghUser.login || 'Designer',
        avatarUrl: ghUser.avatar_url ?? null,
      };
    }

    const existingAccount = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: profile.providerAccountId,
        },
      },
      include: { user: true },
    });

    let userId: string;
    if (existingAccount) {
      userId = existingAccount.userId;
    } else {
      const existingByEmail = await this.prisma.user.findUnique({
        where: { email: profile.email },
      });
      if (existingByEmail) {
        await this.prisma.oAuthAccount.create({
          data: {
            userId: existingByEmail.id,
            provider,
            providerAccountId: profile.providerAccountId,
          },
        });
        userId = existingByEmail.id;
      } else {
        const created = await this.prisma.user.create({
          data: {
            email: profile.email,
            name: profile.name,
            avatarUrl: profile.avatarUrl,
            oauthAccounts: {
              create: {
                provider,
                providerAccountId: profile.providerAccountId,
              },
            },
          },
        });
        userId = created.id;
      }
    }

    const refreshToken = await this.issueRefreshToken(userId, randomUUID());
    return { refreshToken };
  }
}
