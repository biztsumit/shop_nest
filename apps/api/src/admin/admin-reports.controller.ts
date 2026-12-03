import { Controller, Get, Header, Query, Res } from '@nestjs/common';
import { reportQuerySchema, type ReportQuery, type SalesReport } from '@shop/shared';
import type { Response } from 'express';
import { Auth } from '../auth/auth.decorator.js';
import { AdminReportsService } from './admin-reports.service.js';

@Auth('ADMIN')
@Controller('admin/reports')
export class AdminReportsController {
  constructor(private readonly reports: AdminReportsService) {}

  // GET /api/admin/reports/sales?days=30, or ?from=2026-11-01&to=2026-11-30 (India dates)
  @Get('sales')
  sales(@Query({ schema: reportQuerySchema }) range: ReportQuery): Promise<SalesReport> {
    return this.reports.sales(range);
  }

  // GET /api/admin/reports/orders.csv (the same ranges): a file to open in a spreadsheet
  @Get('orders.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async ordersCsv(@Query({ schema: reportQuerySchema }) range: ReportQuery, @Res({ passthrough: true }) res: Response): Promise<string> {
    const name = 'days' in range ? `orders-last-${range.days}-days.csv` : `orders-${range.from}-to-${range.to}.csv`;
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    // The "BOM" at the start tells Excel the file is UTF-8 (otherwise ₹ and names like
    // "Zoë" come out garbled)
    return `﻿${await this.reports.ordersCsv(range)}`;
  }
}
