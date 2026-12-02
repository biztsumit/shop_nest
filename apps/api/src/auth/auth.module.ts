import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../config/env.js';
import { AccessTokenGuard } from './access-token.guard.js';
import { ApiTokensController } from './api-tokens.controller.js';
import { ApiTokensService } from './api-tokens.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { EmailTokensService } from './email-tokens.service.js';
import { PasswordService } from './password.service.js';
import { RefreshTokensService } from './refresh-tokens.service.js';
import { RolesGuard } from './roles.guard.js';
import { TrustedOriginGuard } from './trusted-origin.guard.js';

@Module({
  imports: [
    // registerAsync: the secret comes from the validated settings, read when the app starts
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        // Only this algorithm is accepted when verifying: a token claiming "alg: none" (no
        // signature at all) or another algorithm is refused
        signOptions: { algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, ApiTokensController],
  providers: [AuthService, PasswordService, RefreshTokensService, EmailTokensService, ApiTokensService, AccessTokenGuard, RolesGuard, TrustedOriginGuard],
  // Other modules protect their routes with these guards, so they (and what they need: the JWT
  // service, API tokens) are shared
  exports: [AccessTokenGuard, RolesGuard, JwtModule, ApiTokensService],
})
export class AuthModule {}
