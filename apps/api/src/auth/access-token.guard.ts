import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { API_TOKEN_PREFIX } from '@shop/shared';
import type { Request, Response } from 'express';
import { ApiTokensService } from './api-tokens.service.js';
import type { AccessTokenPayload } from './auth-user.js';
import { LOGIN_ONLY } from './login-only.decorator.js';
import { Roles } from './roles.guard.js';
import { ACCESS_AUDIENCE, TOKEN_ISSUER } from './tokens.js';

// A GUARD runs before the route handler and decides if the request may continue.
// This one requires "Authorization: Bearer <token>", one of two kinds:
//   - an access token: one this API signed (a JWT), not yet expired, of the right kind (audience)
//   - an admin API token ("shn_…", packages/shared/src/api-tokens.ts), for tools like the MCP
//     server: only on admin routes, read-only unless it's a WRITE token, and never on @LoginOnly() ones
// Then it records who the user is on the request.
//
// Use it on a route or a whole controller: @UseGuards(AccessTokenGuard)
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly apiTokens: ApiTokensService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

    if (!token) {
      throw this.unauthorized(context, 'Please log in first.');
    }
    if (token.startsWith(API_TOKEN_PREFIX)) {
      return this.checkApiToken(context, req, token);
    }
    try {
      // Checks the signature (made with OUR secret), the expiry, the issuer and the audience
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        issuer: TOKEN_ISSUER,
        audience: ACCESS_AUDIENCE,
      });
      req.user = { id: payload.sub, role: payload.role };
      return true;
    } catch {
      // Expired, tampered with, signed with another secret, or another kind of token: to the
      // client it's all the same, "log in again". (The exact reason isn't given to attackers.)
      throw this.unauthorized(context, 'Your session has ended. Please log in again.');
    }
  }

  private async checkApiToken(context: ExecutionContext, req: Request, token: string): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    // Where it may be used is checked first: no database lookup for a token used in the wrong place
    if (!this.reflector.getAllAndOverride(Roles, targets)?.includes('ADMIN')) {
      throw new ForbiddenException('API tokens only work for the admin API.');
    }
    if (this.reflector.getAllAndOverride<boolean>(LOGIN_ONLY, targets)) {
      throw new ForbiddenException("An API token can't do this: log in to the shop instead.");
    }

    const found = await this.apiTokens.authenticate(token);
    if (!found) {
      // Unknown, revoked or expired: like JWTs, the exact reason isn't given
      throw this.unauthorized(context, 'This API token no longer works. Make a new one in the admin area (API tokens).');
    }
    if (found.scope === 'READ' && req.method !== 'GET' && req.method !== 'HEAD') {
      throw new ForbiddenException('This API token can only read. Changes need a read and write token.');
    }
    // RolesGuard runs next and checks the CURRENT role in the database: a token stops working
    // the moment its owner stops being an admin
    req.user = { id: found.userId, role: found.role };
    req.apiToken = { id: found.tokenId, scope: found.scope };
    return true;
  }

  // 401 + the standard header saying which kind of credentials this API expects
  private unauthorized(context: ExecutionContext, message: string): UnauthorizedException {
    context.switchToHttp().getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer');
    return new UnauthorizedException(message);
  }
}
