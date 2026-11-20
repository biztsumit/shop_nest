import { Module } from '@nestjs/common';
import { ShiprocketModule } from '../shipping/shiprocket.module.js';
import { DeliveryController } from './delivery.controller.js';
import { DeliveryService } from './delivery.service.js';

// Delivery estimates by PIN code (and whether cash on delivery is possible there)
@Module({
  imports: [ShiprocketModule],
  controllers: [DeliveryController],
  providers: [DeliveryService],
  exports: [DeliveryService],   // orders: no cash on delivery where no courier collects cash
})
export class DeliveryModule {}
