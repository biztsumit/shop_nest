import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { AssistantMissesController } from './assistant-misses.controller.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

// The storefront's chat (Phase 16): answers from the catalog and, for a logged-in shopper, their
// own orders. No AI model.
@Module({
  imports: [AuthModule, CatalogModule, OrdersModule],
  controllers: [AssistantController, AssistantMissesController],
  providers: [AssistantService],
})
export class AssistantModule {}
