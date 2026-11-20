import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  adminReturnListQuerySchema,
  bookShipmentSchema,
  createReturnSchema,
  orderNumberSchema,
  refundReturnSchema,
  rejectReturnSchema,
  returnNumberSchema,
  type AdminOrder,
  type AdminReturnListQuery,
  type AdminReturnSummary,
  type BookShipment,
  type CreateReturn,
  type Order,
  type RefundReturn,
  type RejectReturn,
} from '@shop/shared';
import { Auth } from '../auth/auth.decorator.js';
import type { AuthUser } from '../auth/auth-user.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ReturnsService } from './returns.service.js';

// The shopper: asking to send items back from a delivered order, and changing their mind
@Auth()
@Controller('orders/:number/returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  // POST /api/orders/SN000123/returns  { items: [{ orderItemId, quantity }], reason, note }
  @Post()
  request(
    @CurrentUser() user: AuthUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
    @Body({ schema: createReturnSchema }) input: Required<CreateReturn>,
  ): Promise<Order> {
    return this.returns.request(user.id, number, input);
  }

  // POST /api/orders/SN000123/returns/RT000001/cancel: only before the shop approves it
  @Post(':returnNumber/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('number', { schema: orderNumberSchema }) number: string,
    @Param('returnNumber', { schema: returnNumberSchema }) returnNumber: string,
  ): Promise<Order> {
    return this.returns.cancel(user.id, number, returnNumber);
  }
}

// The shop: the returns waiting for something, and each step (approve or reject, book the
// pickup, mark it received, refund). Each step answers with the order, as the admin order page
// shows it.
@Auth('ADMIN')
@Controller('admin/returns')
export class AdminReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  // GET /api/admin/returns?status=open
  @Get()
  list(@Query({ schema: adminReturnListQuerySchema }) query: AdminReturnListQuery): Promise<AdminReturnSummary[]> {
    return this.returns.list(query);
  }

  @Post(':number/approve')
  @HttpCode(200)
  approve(@CurrentUser() admin: AuthUser, @Param('number', { schema: returnNumberSchema }) number: string): Promise<AdminOrder> {
    return this.returns.approve(number, admin.id);
  }

  // { reason }: told to the shopper
  @Post(':number/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() admin: AuthUser,
    @Param('number', { schema: returnNumberSchema }) number: string,
    @Body({ schema: rejectReturnSchema }) input: RejectReturn,
  ): Promise<AdminOrder> {
    return this.returns.reject(number, input.reason, admin.id);
  }

  // { weightGrams, lengthCm, breadthCm, heightCm }: the parcel the courier collects
  @Post(':number/pickup')
  @HttpCode(200)
  bookPickup(
    @CurrentUser() admin: AuthUser,
    @Param('number', { schema: returnNumberSchema }) number: string,
    @Body({ schema: bookShipmentSchema }) pkg: BookShipment,
  ): Promise<AdminOrder> {
    return this.returns.bookPickup(number, pkg, admin.id);
  }

  @Post(':number/receive')
  @HttpCode(200)
  receive(@CurrentUser() admin: AuthUser, @Param('number', { schema: returnNumberSchema }) number: string): Promise<AdminOrder> {
    return this.returns.receive(number, admin.id);
  }

  // { reference }: cash-on-delivery orders only (how the shop paid it back)
  @Post(':number/refund')
  @HttpCode(200)
  refund(
    @CurrentUser() admin: AuthUser,
    @Param('number', { schema: returnNumberSchema }) number: string,
    @Body({ schema: refundReturnSchema }) input: RefundReturn,
  ): Promise<AdminOrder> {
    return this.returns.refund(number, input, admin.id);
  }
}
