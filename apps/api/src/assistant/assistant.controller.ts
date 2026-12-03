import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { assistantMessageSchema, type AssistantMessage, type AssistantReply } from '@shop/shared';
import { AssistantService } from './assistant.service.js';

// The storefront's chat. No login: it only reads the public catalog.
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  // POST /api/assistant/messages  { message: "kurta under 2000" }
  @Post('messages')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  reply(@Body({ schema: assistantMessageSchema }) { message }: AssistantMessage): Promise<AssistantReply> {
    return this.assistant.reply(message);
  }
}
