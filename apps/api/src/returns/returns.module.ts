import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ShiprocketModule } from '../shipping/shiprocket.module.js';
import { AdminReturnsController, ReturnsController } from './returns.controller.js';
import { ReturnsService } from './returns.service.js';

// Returns: shoppers send items back for a refund (see returns.ts in @shop/shared)
@Module({
  imports: [AuthModule, OrdersModule, AdminModule, PaymentsModule, ShiprocketModule],
  controllers: [ReturnsController, AdminReturnsController],
  providers: [ReturnsService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
