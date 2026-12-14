// Relayer endpoint: POST /api/faucet { "address": "0x..." }
// Pays the gas for faucet.claimFor(address), which sends 100 test cUSD plus a small ETH drip,
// enough for a brand-new wallet to pay its first invoices.
// The one-claim-per-day limit lives in the contract, so this function cannot be used to bypass it.
import { createPublicClient, createWalletClient, fallback, getAddress, http, isAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { ADDRESSES, faucetAbi } from "../../src/contracts";
import { RPC_URLS } from "../../src/rpc";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function formatWait(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.ceil((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  let address: unknown;
  try {
    ({ address } = (await req.json()) as { address?: unknown });
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  if (typeof address !== "string" || !isAddress(address)) return json({ error: "Invalid wallet address." }, 400);

  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) return json({ error: "Faucet relayer is not configured." }, 500);

  const recipient = getAddress(address);
  const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
  // Optional private RPC first (RPC_URL env var), then the public fallback list.
  const urls = [process.env.RPC_URL, ...RPC_URLS].filter((u): u is string => !!u);
  const transport = fallback(urls.map((url) => http(url, { timeout: 8_000, retryCount: 1 })));
  const publicClient = createPublicClient({ chain: baseSepolia, transport });
  const walletClient = createWalletClient({ account, chain: baseSepolia, transport });

  try {
    const nextClaimAt = await publicClient.readContract({
      address: ADDRESSES.faucet,
      abi: faucetAbi,
      functionName: "nextClaimAt",
      args: [recipient],
    });
    const now = Math.floor(Date.now() / 1000);
    if (Number(nextClaimAt) > now) {
      return json(
        { error: `This wallet already claimed today. Try again in ${formatWait(Number(nextClaimAt) - now)}.` },
        429,
      );
    }

    const { request } = await publicClient.simulateContract({
      account,
      address: ADDRESSES.faucet,
      abi: faucetAbi,
      functionName: "claimFor",
      args: [recipient],
    });
    const hash = await walletClient.writeContract(request);
    return json({ hash });
  } catch (error) {
    const e = error as { shortMessage?: string; message?: string };
    console.error("claim failed", e.message);
    return json({ error: e.shortMessage ?? "The faucet could not send cUSD right now. Please try again." }, 502);
  }
};

export const config = { path: "/api/faucet" };
