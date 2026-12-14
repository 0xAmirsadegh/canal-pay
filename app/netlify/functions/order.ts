// Demo store backend: GET /api/order?id=<orderId>
// Before "shipping", the store's server checks the gateway itself instead of trusting the
// browser: isPaid(store, orderId) is read straight from the chain. A paid order gets its
// licence key, derived from the order id so the same order always gets the same key.
import { createPublicClient, fallback, http, isHex, keccak256, toBytes } from "viem";
import { baseSepolia } from "viem/chains";
import { DEMO_MERCHANT, gateway } from "../../src/contracts";
import { RPC_URLS } from "../../src/rpc";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export default async (req: Request) => {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!isHex(id) || id.length !== 66) return json({ error: "Invalid order id." }, 400);

  const urls = [process.env.RPC_URL, ...RPC_URLS].filter((u): u is string => !!u);
  const client = createPublicClient({
    chain: baseSepolia,
    transport: fallback(urls.map((url) => http(url, { timeout: 8_000, retryCount: 1 }))),
  });

  try {
    const paid = await client.readContract({ ...gateway, functionName: "isPaid", args: [DEMO_MERCHANT, id] });
    if (!paid) return json({ paid: false });
    const k = keccak256(toBytes(`canal-licence:${id}`)).slice(2, 18).toUpperCase();
    return json({ paid: true, licence: `CANAL-${k.slice(0, 4)}-${k.slice(4, 8)}-${k.slice(8, 12)}-${k.slice(12, 16)}` });
  } catch (error) {
    console.error("order lookup failed", (error as Error).message);
    return json({ error: "Could not reach the network. Try again in a moment." }, 502);
  }
};

export const config = { path: "/api/order" };
