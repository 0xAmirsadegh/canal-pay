/** Catalogue of the demo store. Prices are in cUSD (6 decimals). Shared by the UI and the invoice function. */
export type Product = {
  id: string;
  name: string;
  blurb: string;
  price: bigint;
};

export const STORE_NAME = "Canal Demo Store";

export const PRODUCTS: Product[] = [
  { id: "guide", name: "Stablecoin Payments Field Guide", blurb: "PDF · 64 pages", price: 5_000000n },
  { id: "pro-month", name: "Canal Pro, 1 month", blurb: "Hosted checkout and webhooks", price: 12_000000n },
  { id: "pro-half", name: "Canal Pro, 6 months", blurb: "One month free", price: 60_000000n },
];

/** Invoices from the store stay payable for 30 minutes. */
export const STORE_INVOICE_TTL = 30 * 60;
