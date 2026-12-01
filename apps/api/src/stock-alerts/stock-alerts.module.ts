import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StockAlertsController } from './stock-alerts.controller.js';
import { LowStockService } from './low-stock.service.js';
import { StockAlertsService } from './stock-alerts.service.js';

@Module({
  imports: [AuthModule],   // for its guards
  controllers: [StockAlertsController],
  // (Low-stock alerts are for admins: about the same stock, the other way round)
  providers: [StockAlertsService, LowStockService],
  exports: [StockAlertsService, LowStockService],   // the scheduled jobs send the emails
})
export class StockAlertsModule {}
