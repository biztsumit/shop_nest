import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StoreCreditController } from './store-credit.controller.js';
import { StoreCreditService } from './store-credit.service.js';

// Global: orders spend store credit, refunds add to it, in their own transactions
@Global()
@Module({
  imports: [AuthModule],   // for its guards
  controllers: [StoreCreditController],
  providers: [StoreCreditService],
  exports: [StoreCreditService],
})
export class StoreCreditModule {}
