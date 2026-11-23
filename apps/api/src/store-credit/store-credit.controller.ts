import { Controller, Get } from '@nestjs/common';
import type { StoreCredit } from '@shop/shared';
import { Auth } from '../auth/auth.decorator.js';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { StoreCreditService } from './store-credit.service.js';

@Auth()
@Controller('store-credit')
export class StoreCreditController {
  constructor(private readonly storeCredit: StoreCreditService) {}

  // GET /api/store-credit: "My store credit"
  @Get()
  get(@CurrentUser() user: AuthUser): Promise<StoreCredit> {
    return this.storeCredit.get(user.id);
  }
}
