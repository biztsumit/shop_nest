import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { createApiTokenSchema, type ApiToken, type CreateApiToken, type CreatedApiToken } from '@shop/shared';
import { z } from 'zod';
import { ApiTokensService } from './api-tokens.service.js';
import { Auth } from './auth.decorator.js';
import type { AuthUser } from './auth-user.js';
import { CurrentUser } from './current-user.decorator.js';
import { LoginOnly } from './login-only.decorator.js';

// An admin's own API tokens. Logged in for real only: an API token can't manage tokens.
@Auth('ADMIN')
@LoginOnly()
@Controller('admin/api-tokens')
export class ApiTokensController {
  constructor(private readonly apiTokens: ApiTokensService) {}

  // GET /api/admin/api-tokens
  @Get()
  list(@CurrentUser() admin: AuthUser): Promise<ApiToken[]> {
    return this.apiTokens.list(admin.id);
  }

  // POST /api/admin/api-tokens  { name, scope: "READ" | "WRITE", expiresInDays: 30 | 90 | 365 }
  // → { token, apiToken }: the token is in this answer only, never again
  @Post()
  create(@CurrentUser() admin: AuthUser, @Body({ schema: createApiTokenSchema }) body: CreateApiToken): Promise<CreatedApiToken> {
    return this.apiTokens.create(admin.id, body);
  }

  // DELETE /api/admin/api-tokens/:id: revoked at once (the row stays, for its history)
  @Delete(':id')
  revoke(@CurrentUser() admin: AuthUser, @Param('id', { schema: z.uuid() }) id: string): Promise<ApiToken> {
    return this.apiTokens.revoke(admin.id, id);
  }
}
