import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { assistantMessageSchema, type AssistantMessage, type AssistantReply } from '@shop/shared';
import type { AuthUser } from '../auth/auth-user.js';
import { OptionalUser } from '../auth/current-user.decorator.js';
import { OptionalLoginGuard } from '../auth/optional-login.guard.js';
import { AssistantService } from './assistant.service.js';

// The storefront's chat. No login needed to search; logged in, it can also answer about the
// shopper's own orders.
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  // POST /api/assistant/messages  { message: "kurta under 2000" }
  @Post('messages')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseGuards(OptionalLoginGuard)
  reply(@Body({ schema: assistantMessageSchema }) { message }: AssistantMessage, @OptionalUser() user?: AuthUser): Promise<AssistantReply> {
    return this.assistant.reply(message, user);
  }
}
