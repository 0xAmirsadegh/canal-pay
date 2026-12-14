import { useAccount, useWatchAsset } from "wagmi";

/** One-click "add this token to my wallet" (EIP-747), so balances show up in MetaMask, Rabby and others. */
export function AddTokenButton({ address, symbol, decimals = 6 }: { address: `0x${string}`; symbol: string; decimals?: number }) {
  const { isConnected } = useAccount();
  const { watchAsset, isPending, isSuccess } = useWatchAsset();
  if (!isConnected) return null;
  return (
    <button
      type="button"
      className="link-btn"
      onClick={() => watchAsset({ type: "ERC20", options: { address, symbol, decimals } })}
      disabled={isPending || isSuccess}
    >
      {isSuccess ? `✓ ${symbol} added to your wallet` : `+ Add ${symbol} to your wallet`}
    </button>
  );
}
