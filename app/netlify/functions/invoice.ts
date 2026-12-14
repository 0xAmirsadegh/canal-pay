// Demo store backend: POST /api/invoice { "product": "guide" }
// Signs an EIP-712 invoice for one catalogue item with the store's signer key and returns a
// payment link. This is what a real store's server does: invoices cost no gas to create, the
// price comes from the server (never from the browser), and only this key can sign for the store.
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ADDRESSES, DEMO_MERCHANT, INVOICE_DOMAIN, INVOICE_TYPES } from "../../src/contracts";
import { checkoutUrl, encodeLink, randomSalt, toInvoice } from "../../src/link";
import { PRODUCTS, STORE_INVOICE_TTL, STORE_NAME } from "../../src/store";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export default async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  let productId: unknown;
  try {
    ({ product: productId } = (await req.json()) as { product?: unknown });
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const product = PRODUCTS.find((p) => p.id === productId);
  if (!product) return json({ error: "Unknown product." }, 404);

  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) return json({ error: "Store signer is not configured." }, 500);
  const signer = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);

  const unsigned = {
    merchant: DEMO_MERCHANT,
    token: ADDRESSES.usd,
    amount: product.price,
    expiresAt: Math.floor(Date.now() / 1000) + STORE_INVOICE_TTL,
    memo: `${STORE_NAME} · ${product.name}`,
    salt: randomSalt(),
  };

  const signature = await signer.signTypedData({
    domain: INVOICE_DOMAIN,
    types: INVOICE_TYPES,
    primaryType: "Invoice",
    message: toInvoice(unsigned),
  });

  const encoded = encodeLink({ ...unsigned, signature });
  return json({ link: encoded, url: checkoutUrl(encoded, new URL(req.url).origin) });
};

export const config = { path: "/api/invoice" };
