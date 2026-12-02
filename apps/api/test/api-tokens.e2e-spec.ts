import type { NestExpressApplication } from '@nestjs/platform-express';
import { apiTokenListSchema, authResponseSchema, createdApiTokenSchema, problemSchema } from '@shop/shared';
import request from 'supertest';
import { makeAdmin } from '../scripts/make-admin.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './support/create-app.js';
import { createTestPrisma, resetDatabase } from './support/database.js';

// Admin API tokens (for the MCP server): made and revoked by a logged-in admin, then used
// instead of a login, only on admin routes, read-only unless made for writing.

describe('Admin API tokens (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let visitor = 0;
  const http = () => request(app.getHttpServer());
  const PASSWORD = 'correct horse battery';

  const signUp = async (name: string) => {
    const res = await http().post('/api/auth/register').set('X-Forwarded-For', `198.51.100.${++visitor % 250}`)
      .send({ name, email: `${name.toLowerCase()}@example.com`, password: PASSWORD }).expect(201);
    return authResponseSchema.parse(res.body);
  };
  const signUpAdmin = async (name: string) => {
    const session = await signUp(name);
    await makeAdmin(prisma, `${name.toLowerCase()}@example.com`);
    return session;
  };
  const as = (bearer: string) => ({
    get: (path: string) => http().get(path).set('Authorization', `Bearer ${bearer}`),
    post: (path: string, body: object = {}) => http().post(path).set('Authorization', `Bearer ${bearer}`).send(body),
    patch: (path: string, body: object) => http().patch(path).set('Authorization', `Bearer ${bearer}`).send(body),
    delete: (path: string) => http().delete(path).set('Authorization', `Bearer ${bearer}`),
  });
  const makeToken = async (login: string, body: object = { name: 'Claude on my laptop', scope: 'READ' }) =>
    createdApiTokenSchema.parse((await as(login).post('/api/admin/api-tokens', body).expect(201)).body);
  const detail = (res: { body: unknown }) => problemSchema.parse(res.body).detail;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = createTestPrisma();
  });
  beforeEach(async () => {
    await resetDatabase(prisma);
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  describe('making, listing and revoking', () => {
    it('shows the token once; only its hash and a hint are stored; the audit log says who made it', async () => {
      const riya = await signUpAdmin('Riya');
      const { token, apiToken } = await makeToken(riya.accessToken, { name: 'Claude', scope: 'READ', expiresInDays: 30 });

      expect(token).toMatch(/^shn_[\w-]{43}$/);
      expect(apiToken).toMatchObject({ name: 'Claude', scope: 'READ', hint: `${token.slice(0, 8)}…`, lastUsedAt: null, revokedAt: null });
      expect(new Date(apiToken.expiresAt).getTime() - Date.now()).toBeGreaterThan(29.9 * 24 * 3600_000);

      const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: apiToken.id } });
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(token);

      const list = apiTokenListSchema.parse((await as(riya.accessToken).get('/api/admin/api-tokens').expect(200)).body);
      expect(list.map((t) => t.id)).toEqual([apiToken.id]);
      expect(JSON.stringify(list)).not.toContain(token);

      const event = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'api_token.create' } });
      expect(event).toMatchObject({ actorId: riya.user.id, entityType: 'user', entityId: riya.user.id });
      expect(event.summary).toBe(`Made the read-only API token "Claude" (${apiToken.hint}), for 30 days`);
    });

    it('checks what is asked for', async () => {
      const riya = await signUpAdmin('Riya');
      await as(riya.accessToken).post('/api/admin/api-tokens', { name: '', scope: 'READ' }).expect(422);
      await as(riya.accessToken).post('/api/admin/api-tokens', { name: 'x', scope: 'ADMIN' }).expect(422);
      await as(riya.accessToken).post('/api/admin/api-tokens', { name: 'x', scope: 'READ', expiresInDays: 10_000 }).expect(422);
    });

    it('customers can\'t make tokens', async () => {
      const shopper = await signUp('Shopper');
      await as(shopper.accessToken).post('/api/admin/api-tokens', { name: 'x', scope: 'READ' }).expect(403);
    });

    it("revoking stops it at once; an admin can't see or revoke another admin's tokens", async () => {
      const riya = await signUpAdmin('Riya');
      const arjun = await signUpAdmin('Arjun');
      const { token, apiToken } = await makeToken(riya.accessToken);
      await as(token).get('/api/admin/users').expect(200);

      expect(apiTokenListSchema.parse((await as(arjun.accessToken).get('/api/admin/api-tokens').expect(200)).body)).toEqual([]);
      await as(arjun.accessToken).delete(`/api/admin/api-tokens/${apiToken.id}`).expect(404);
      await as(token).get('/api/admin/users').expect(200);

      const revoked = await as(riya.accessToken).delete(`/api/admin/api-tokens/${apiToken.id}`).expect(200);
      expect(revoked.body.revokedAt).not.toBeNull();
      const res = await as(token).get('/api/admin/users').expect(401);
      expect(detail(res)).toBe('This API token no longer works. Make a new one in the admin area (API tokens).');
      expect(await prisma.auditEvent.count({ where: { action: 'api_token.revoke', actorId: riya.user.id } })).toBe(1);
    });
  });

  describe('using one', () => {
    it('reads the admin API as its owner, and notes when it was last used', async () => {
      const riya = await signUpAdmin('Riya');
      const { token, apiToken } = await makeToken(riya.accessToken);

      await as(token).get('/api/admin/users').expect(200);
      await as(token).get('/api/admin/reports/sales?days=7').expect(200);
      expect((await prisma.apiToken.findUniqueOrThrow({ where: { id: apiToken.id } })).lastUsedAt).not.toBeNull();
    });

    it('a READ token can\'t change anything', async () => {
      const riya = await signUpAdmin('Riya');
      const arjun = await signUp('Arjun');
      const { token } = await makeToken(riya.accessToken);

      const res = await as(token).patch(`/api/admin/users/${arjun.user.id}/role`, { role: 'ADMIN' }).expect(403);
      expect(detail(res)).toBe('This API token can only read. Changes need a read and write token.');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: arjun.user.id } })).role).toBe('CUSTOMER');
    });

    it('a WRITE token can, and the audit log names the admin it belongs to', async () => {
      const riya = await signUpAdmin('Riya');
      const arjun = await signUp('Arjun');
      const { token } = await makeToken(riya.accessToken, { name: 'Claude', scope: 'WRITE' });

      await as(token).patch(`/api/admin/users/${arjun.user.id}/role`, { role: 'ADMIN' }).expect(200);
      const event = await prisma.auditEvent.findFirstOrThrow({ where: { action: 'user.role_change', entityId: arjun.user.id } });
      expect(event.actorId).toBe(riya.user.id);
    });

    it('works only on admin routes, not as a shopper login', async () => {
      const riya = await signUpAdmin('Riya');
      const { token } = await makeToken(riya.accessToken, { name: 'Claude', scope: 'WRITE' });

      const res = await as(token).get('/api/addresses').expect(403);
      expect(detail(res)).toBe('API tokens only work for the admin API.');
      await as(token).get('/api/auth/me').expect(403);
    });

    it("can't manage API tokens (a stolen one can't make itself a longer-lived copy)", async () => {
      const riya = await signUpAdmin('Riya');
      const { token, apiToken } = await makeToken(riya.accessToken, { name: 'Claude', scope: 'WRITE' });

      const res = await as(token).post('/api/admin/api-tokens', { name: 'copy', scope: 'WRITE', expiresInDays: 365 }).expect(403);
      expect(detail(res)).toBe("An API token can't do this: log in to the shop instead.");
      await as(token).get('/api/admin/api-tokens').expect(403);
      await as(token).delete(`/api/admin/api-tokens/${apiToken.id}`).expect(403);
      expect(await prisma.apiToken.count()).toBe(1);
    });

    it('stops working the moment its owner is no longer an admin', async () => {
      const riya = await signUpAdmin('Riya');
      const { token } = await makeToken(riya.accessToken);
      await prisma.user.update({ where: { id: riya.user.id }, data: { role: 'CUSTOMER' } });
      await as(token).get('/api/admin/users').expect(403);
    });

    it('stops working when it runs out', async () => {
      const riya = await signUpAdmin('Riya');
      const { token, apiToken } = await makeToken(riya.accessToken);
      await prisma.apiToken.update({ where: { id: apiToken.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await as(token).get('/api/admin/users').expect(401);
    });

    it('a made-up token is refused like a revoked one', async () => {
      await as(`shn_${'x'.repeat(43)}`).get('/api/admin/users').expect(401);
    });
  });

  describe('ending every login', () => {
    it('"log out everywhere" revokes API tokens too', async () => {
      const riya = await signUpAdmin('Riya');
      const { token } = await makeToken(riya.accessToken);
      await as(riya.accessToken).post('/api/auth/logout-all').expect(204);
      await as(token).get('/api/admin/users').expect(401);
    });

    it('a new password revokes them too', async () => {
      const riya = await signUpAdmin('Riya');
      const { token } = await makeToken(riya.accessToken);
      await as(riya.accessToken).post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'another long password' }).expect(200);
      await as(token).get('/api/admin/users').expect(401);
    });
  });
});
