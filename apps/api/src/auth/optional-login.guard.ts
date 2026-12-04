import { Injectable, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AccessTokenGuard } from './access-token.guard.js';

// For routes anyone may use, that do more for someone logged in (the shop assistant: a guest
// can search, a shopper can also ask about their orders).
//   no Authorization header  → a guest: the route runs, with no req.user
//   a token                  → checked exactly as AccessTokenGuard does. A bad or expired one
//                              is refused (401), NOT quietly treated as a guest: the web app then
//                              refreshes the login and asks again, instead of telling a logged-in
//                              shopper to log in.
// Read the user with @OptionalUser().
@Injectable()
export class OptionalLoginGuard extends AccessTokenGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    if (!req.headers.authorization) return true;
    return super.canActivate(context);
  }
}
