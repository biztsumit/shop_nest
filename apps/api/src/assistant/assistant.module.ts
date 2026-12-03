import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

// The storefront's chat (Phase 16): answers from the catalog, no AI model
@Module({
  imports: [CatalogModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
