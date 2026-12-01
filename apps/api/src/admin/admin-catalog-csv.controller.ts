import { Body, Controller, Get, Header, HttpCode, Post, Query, Res, UnsupportedMediaTypeException } from '@nestjs/common';
import { catalogImportQuerySchema, type CatalogImportQuery, type CatalogImportResult } from '@shop/shared';
import type { Response } from 'express';
import { Auth } from '../auth/auth.decorator.js';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CatalogCsvService } from './catalog-csv.service.js';

// Products and stock as a spreadsheet (see catalog-csv.service.ts)
@Auth('ADMIN')
@Controller('admin/products')
export class AdminCatalogCsvController {
  constructor(private readonly csv: CatalogCsvService) {}

  // GET /api/admin/products/export.csv: one row per variant
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(@Res({ passthrough: true }) res: Response): Promise<string> {
    res.setHeader('Content-Disposition', 'attachment; filename="products.csv"');
    return `﻿${await this.csv.exportCsv()}`;   // the BOM: Excel then reads it as UTF-8
  }

  // POST /api/admin/products/import?apply=true, the file itself as the body (Content-Type: text/csv).
  // Always 200 with what the file does (or would do), its errors line by line.
  @Post('import')
  @HttpCode(200)
  importCsv(
    @CurrentUser() admin: AuthUser,
    @Query({ schema: catalogImportQuerySchema }) query: CatalogImportQuery,
    @Body() body: unknown,
  ): Promise<CatalogImportResult> {
    if (typeof body !== 'string') throw new UnsupportedMediaTypeException('Send the CSV file itself as the body, with Content-Type: text/csv.');
    return this.csv.importCsv(body, query.apply, admin.id);
  }
}
