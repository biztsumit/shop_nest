import { createHash, randomBytes } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { API_TOKEN_PREFIX, type ApiToken, type ApiTokenScope, type CreateApiToken, type CreatedApiToken, type Role } from '@shop/shared';
import { AuditService } from '../audit/audit.service.js';
import type { ApiToken as ApiTokenRow } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

// Admin API tokens: see packages/shared/src/api-tokens.ts for what they are and their rules.
// This service makes, lists and revokes them; AccessTokenGuard calls authenticate().

const sha256 = (token: string): string => createHash('sha256').update(token).digest('hex');
const DAY_MS = 24 * 60 * 60 * 1000;
// "Last used" is written at most once a minute per token: a tool making many calls in a row
// shouldn't write a row each time
const LAST_USED_EVERY_MS = 60_000;

export type ApiTokenUser = { userId: string; role: Role; tokenId: string; scope: ApiTokenScope };

@Injectable()
export class ApiTokensService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: string, { name, scope, expiresInDays }: CreateApiToken, now = new Date()): Promise<CreatedApiToken> {
    // 32 random bytes = 43 base64url characters: as hard to guess as an AES-256 key
    const token = `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.apiToken.create({
        data: { userId, name, scope, tokenHash: sha256(token), hint: `${token.slice(0, 8)}…`, expiresAt: new Date(now.getTime() + expiresInDays * DAY_MS) },
      });
      await this.audit.record(tx, {
        actorId: userId,
        action: 'api_token.create',
        entityType: 'user',
        entityId: userId,
        summary: `Made the ${scope === 'WRITE' ? 'read and write' : 'read-only'} API token "${name}" (${created.hint}), for ${expiresInDays} days`,
      });
      return created;
    });
    return { token, apiToken: toApiToken(row) };
  }

  // Their own tokens, newest first: revoked and expired ones too (for the history), but not forever
  async list(userId: string, now = new Date()): Promise<ApiToken[]> {
    const rows = await this.prisma.apiToken.findMany({
      where: { userId, OR: [{ revokedAt: null, expiresAt: { gt: new Date(now.getTime() - 30 * DAY_MS) } }, { revokedAt: { gt: new Date(now.getTime() - 30 * DAY_MS) } }] },
      orderBy: { id: 'desc' },
    });
    return rows.map(toApiToken);
  }

  // Only the owner's own tokens: an admin can't revoke (or find out about) another admin's.
  // Revoking twice is fine (the first date stays).
  async revoke(userId: string, id: string): Promise<ApiToken> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.apiToken.findFirst({ where: { id, userId } });
      if (!row) throw new NotFoundException('No such API token');
      if (row.revokedAt) return toApiToken(row);

      const revoked = await tx.apiToken.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, { actorId: userId, action: 'api_token.revoke', entityType: 'user', entityId: userId, summary: `Revoked the API token "${row.name}" (${row.hint})` });
      return toApiToken(revoked);
    });
  }

  // A new password, or "log out everywhere": every token stops working too
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.apiToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  // Who this token belongs to, if it still works (not revoked, not expired). null otherwise:
  // the caller doesn't learn which of the reasons it was.
  async authenticate(token: string, now = new Date()): Promise<ApiTokenUser | null> {
    const row = await this.prisma.apiToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { select: { role: true } } } });
    if (!row || row.revokedAt || row.expiresAt <= now) return null;

    await this.prisma.apiToken.updateMany({
      where: { id: row.id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - LAST_USED_EVERY_MS) } }] },
      data: { lastUsedAt: now },
    });
    return { userId: row.userId, role: row.user.role, tokenId: row.id, scope: row.scope };
  }
}

const toApiToken = (row: ApiTokenRow): ApiToken => ({
  id: row.id,
  name: row.name,
  scope: row.scope,
  hint: row.hint,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
});
