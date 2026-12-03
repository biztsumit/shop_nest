// Everything the API and the web app must agree on lives here, written ONCE.
// The API returns these shapes; the web app checks what it receives against the same schemas.
// Change a shape here and TypeScript points at every place, in both apps, that needs updating.
export * from "./health.js";
export * from "./problem.js";
export * from "./money.js";
export * from "./catalog.js";
export * from "./size-guide.js";
export * from "./auth.js";
export * from "./address.js";
export * from "./cart.js";
export * from "./orders.js";
export * from "./coupons.js";
export * from "./reviews.js";
export * from "./payments.js";
export * from "./admin.js";
export * from "./reports.js";
export * from "./uploads.js";
export * from "./audit.js";
export * from "./stock-alerts.js";
export * from "./email-preferences.js";
export * from "./invoices.js";
export * from "./credit-notes.js";
export * from "./returns.js";
export * from "./store-credit.js";
export * from "./delivery.js";
export * from "./shipping.js";
export * from "./search.js";
export * from "./photos.js";
export * from "./recommendations.js";
export * from "./catalog-csv.js";
export * from "./api-tokens.js";
export * from "./assistant.js";
