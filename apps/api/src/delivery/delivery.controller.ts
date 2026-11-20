import { Controller, Get, Header, Query } from '@nestjs/common';
import { deliveryEstimateQuerySchema, type DeliveryEstimate } from '@shop/shared';
import { DeliveryService } from './delivery.service.js';

// GET /api/delivery-estimate?pincode=411001: public, for the product page and checkout
@Controller('delivery-estimate')
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get()
  // The same for everyone; dates move on daily, so not for long
  @Header('Cache-Control', 'public, max-age=1800')
  estimate(@Query({ schema: deliveryEstimateQuerySchema }) query: { pincode: string }): Promise<DeliveryEstimate> {
    return this.delivery.estimate(query.pincode);
  }
}
