import { z } from "zod";
import { photoColourSchema } from "./photos.js";
import { gstRateSchema, hsnCodeSchema } from "./invoices.js";
import { categorySchema, lowStockAtSchema, productStatusSchema, slugSchema, variantOptionsSchema } from "./catalog.js";
import { fitNoteSchema, sizeGuideSchema } from "./size-guide.js";
import { paiseSchema } from "./money.js";
import { orderSchema, orderStatusSchema, orderSummarySchema } from "./orders.js";
import { refundSchema } from "./payments.js";
import { reviewSchema } from "./reviews.js";
import { adminShipmentSchema } from "./shipping.js";

// What admins send and get back. Update schemas are built from fields WITHOUT defaults:
// zod's .partial() keeps .default(), which would quietly reset every field not sent.

// ---------- Products ----------

const imageInput = z.object({ url: z.url({ protocol: /^https?$/ }), alt: z.string().trim().max(300).default(""), colour: photoColourSchema.default(null) });

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(1, "is required").max(200),
    slug: slugSchema,
    description: z.string().trim().max(10_000),
    fitNote: fitNoteSchema,
    status: productStatusSchema,
    categoryId: z.uuid().nullable(),
    hsnCode: hsnCodeSchema,
    gstRate: gstRateSchema,
    // The whole list, in order (the first is the main photo): replaces what's there
    images: z.array(imageInput).max(20),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "send at least one field to change");

export const updateVariantSchema = z
  .object({
    options: variantOptionsSchema,
    sku: z.string().trim().regex(/^[A-Za-z0-9._-]{1,64}$/, "letters, digits, . _ - (up to 64)").nullable(),
    price: paiseSchema,
    compareAtPrice: paiseSchema.nullable(),
    stock: z.number().int().min(0, "can't be negative"),
    lowStockAt: lowStockAtSchema,
  })
  .partial()
  // "Only if the stock is still this": a change worked out from stock someone looked at a
  // moment ago (3 left → "make it 20") mustn't wipe out a sale made in between. 409 if it moved.
  .extend({ ifStock: z.number().int().min(0).optional() })
  .refine((v) => Object.keys(v).some((k) => k !== "ifStock"), "send at least one field to change");

export const adminProductListQuerySchema = z.object({
  search: z.string().trim().max(100).optional().transform((s) => s || undefined),
  status: productStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.uuid().optional(),
});

// One row in the admin product table
export const adminProductSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  status: productStatusSchema,
  category: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  price: z.number().int(),   // the cheapest variant
  stock: z.number().int(),   // all variants together
  variantCount: z.number().int(),
  imageUrl: z.string().nullable(),
  updatedAt: z.string(),
});

export const adminVariantSchema = z.object({
  id: z.uuid(),
  options: z.record(z.string(), z.string()),
  sku: z.string().nullable(),
  price: z.number().int(),
  compareAtPrice: z.number().int().nullable(),
  stock: z.number().int(),
  lowStockAt: z.number().int(),   // warn when stock is this or lower
});

// The product editor
export const adminProductDetailSchema = adminProductSchema.omit({ category: true, imageUrl: true }).extend({
  description: z.string(),
  fitNote: z.string(),
  categoryId: z.uuid().nullable(),
  hsnCode: z.string(),
  gstRate: z.number(),
  images: z.array(z.object({ url: z.string(), alt: z.string(), colour: z.string().nullable() })),
  variants: z.array(adminVariantSchema),
});

// ---------- Categories ----------

// GET /api/admin/categories: every category, with what only admins edit
export const adminCategorySchema = categorySchema.extend({
  description: z.string(),
  sizeGuide: sizeGuideSchema.nullable(),
});
export const adminCategoryListSchema = z.array(adminCategorySchema);

// PATCH /api/admin/categories/:id
export const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1, "is required").max(100),
    description: z.string().trim().max(2000),
    // null = no chart of its own (its parent's is used, if any)
    sizeGuide: sizeGuideSchema.nullable(),
  })
  .partial()
  .refine((c) => Object.keys(c).length > 0, "send at least one field to change");

export type AdminCategory = z.infer<typeof adminCategorySchema>;
export type UpdateCategory = z.infer<typeof updateCategorySchema>;

// ---------- Orders ----------

export const adminOrderListQuerySchema = z.object({
  status: orderStatusSchema.optional(),
  // An order number ("SN000123") or part of the customer's email
  search: z.string().trim().max(100).optional().transform((s) => s || undefined),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.uuid().optional(),
});

const customerSchema = z.object({ id: z.uuid(), name: z.string(), email: z.string() });

export const adminOrderSummarySchema = orderSummarySchema.extend({ customer: customerSchema });

export const adminOrderSchema = orderSchema.extend({
  customer: customerSchema,
  payment: z
    .object({
      status: z.string(),
      method: z.string().nullable(),
      amount: z.number().int(),
      refundedAmount: z.number().int(),
      providerPaymentId: z.string().nullable(),
    })
    .nullable(),
  refunds: z.array(refundSchema),
  shipment: adminShipmentSchema.nullable(),
  // Whether parcels can be booked with Shiprocket from this page (the shop has its keys)
  shiprocketEnabled: z.boolean(),
  // Whether return pickups can be booked with Shiprocket (its keys, and the address returns go to)
  returnPickupEnabled: z.boolean(),
});

// ---------- Reviews ----------

export const moderateReviewSchema = z.object({ hidden: z.boolean() });

// A review as moderators see it: hidden ones too, and which product it is about
export const adminReviewSchema = reviewSchema.extend({ hidden: z.boolean(), product: z.object({ name: z.string(), slug: z.string() }) });

export type UpdateProduct = z.infer<typeof updateProductSchema>;
export type UpdateVariant = z.infer<typeof updateVariantSchema>;
export type AdminProductListQuery = z.infer<typeof adminProductListQuerySchema>;
export type AdminProduct = z.infer<typeof adminProductSchema>;
export type AdminVariant = z.infer<typeof adminVariantSchema>;
export type AdminProductDetail = z.infer<typeof adminProductDetailSchema>;
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;
export type AdminOrderSummary = z.infer<typeof adminOrderSummarySchema>;
export type AdminOrder = z.infer<typeof adminOrderSchema>;
export type ModerateReview = z.infer<typeof moderateReviewSchema>;
export type AdminReview = z.infer<typeof adminReviewSchema>;
