import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ReturnsModule } from '../returns/returns.module.js';
import { AdminShipmentsController, CourierWebhookController } from './shipping.controller.js';
import { ShippingService } from './shipping.service.js';
import { ShiprocketModule } from './shiprocket.module.js';

// Parcels: booking with Shiprocket, and tracking (webhook + a scheduled check), for parcels going
// out and return pickups coming back (a return reaching the shop: ReturnsService.receive)
@Module({
  imports: [AuthModule, AdminModule, ShiprocketModule, ReturnsModule],   // guards; AdminOrdersService moves orders on
  controllers: [AdminShipmentsController, CourierWebhookController],
  providers: [ShippingService],
  exports: [ShippingService, ShiprocketModule],
})
export class ShippingModule {}
