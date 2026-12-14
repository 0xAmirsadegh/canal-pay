import { useBalance, useReadContracts } from "wagmi";
import { ADDRESSES, DEPLOYED, TOKENS, erc20Abi, faucet, gateway, type Address, type Hex } from "./contracts";

type Payment = {
  status: number;
  paidAt: bigint;
  merchant: Address;
  payer: Address;
  token: Address;
  orderId: Hex;
  amount: bigint;
  fee: bigint;
  refunded: bigint;
};

export type { Payment };

/** Gateway-wide numbers for the hero. */
export function useStats() {
  const { data } = useReadContracts({
    contracts: [
      { ...gateway, functionName: "totalPayments" },
      { ...gateway, functionName: "feeBps" },
      ...TOKENS.map((t) => ({ ...gateway, functionName: "volume" as const, args: [t.address] as const })),
    ],
    query: { enabled: DEPLOYED, refetchInterval: 30_000 },
  });
  const volume = TOKENS.reduce((sum, _t, i) => sum + ((data?.[2 + i]?.result as bigint | undefined) ?? 0n), 0n);
  return {
    totalPayments: (data?.[0]?.result as bigint | undefined) ?? 0n,
    feeBps: Number((data?.[1]?.result as number | undefined) ?? 50),
    /** All accepted tokens are 6-decimal stablecoins, so their volumes can be added for display. */
    volume,
  };
}

/** The connected wallet's balances of every accepted token, plus faucet timing. */
export function useWallet(address: Address | undefined) {
  const eth = useBalance({ address, query: { enabled: !!address } });
  const { data } = useReadContracts({
    contracts: [
      ...TOKENS.map((t) => ({ address: t.address, abi: erc20Abi, functionName: "balanceOf" as const, args: [address!] as const })),
      { ...faucet, functionName: "nextClaimAt", args: [address!] },
      { ...faucet, functionName: "tokenAmount" },
    ],
    query: { enabled: DEPLOYED && !!address, refetchInterval: 20_000 },
  });
  const balances = Object.fromEntries(
    TOKENS.map((t, i) => [t.address.toLowerCase(), (data?.[i]?.result as bigint | undefined) ?? 0n]),
  ) as Record<string, bigint>;
  return {
    eth: eth.data?.value,
    balances,
    balanceOf: (token: Address) => balances[token.toLowerCase()] ?? 0n,
    nextClaimAt: Number((data?.[TOKENS.length]?.result as bigint | undefined) ?? 0n),
    faucetAmount: (data?.[TOKENS.length + 1]?.result as bigint | undefined) ?? 100_000000n,
    cusd: balances[ADDRESSES.usd.toLowerCase()] ?? 0n,
  };
}

export type MerchantProfile = { name: string; payout: Address; signer: Address; registeredAt: bigint };

/** A merchant's profile, balances and latest payments, all read from the gateway. */
export function useMerchant(merchant: Address | undefined, pageSize = 25) {
  const { data, isLoading, refetch } = useReadContracts({
    contracts: [
      { ...gateway, functionName: "merchantOf", args: [merchant!] },
      { ...gateway, functionName: "paymentCountOf", args: [merchant!] },
      { ...gateway, functionName: "paymentsOf", args: [merchant!, 0n, BigInt(pageSize)] },
      ...TOKENS.map((t) => ({
        ...gateway,
        functionName: "merchantBalance" as const,
        args: [merchant!, t.address] as const,
      })),
    ],
    query: { enabled: DEPLOYED && !!merchant, refetchInterval: 15_000 },
  });
  const profile = data?.[0]?.result as MerchantProfile | undefined;
  return {
    isLoading,
    refetch,
    registered: !!profile && profile.registeredAt > 0n,
    profile,
    paymentCount: Number((data?.[1]?.result as bigint | undefined) ?? 0n),
    payments: ((data?.[2]?.result as readonly Payment[] | undefined) ?? []) as Payment[],
    balances: TOKENS.map((t, i) => ({ token: t, amount: (data?.[3 + i]?.result as bigint | undefined) ?? 0n })),
  };
}
