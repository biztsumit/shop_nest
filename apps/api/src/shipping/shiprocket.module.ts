import { Module } from '@nestjs/common';
import { ShiprocketClient } from './shiprocket.client.js';

// Shiprocket's API client on its own, so parcels going out (ShippingModule) and return pickups
// (ReturnsModule) share one client: one login, one token
@Module({
  providers: [ShiprocketClient],
  exports: [ShiprocketClient],
})
export class ShiprocketModule {}
