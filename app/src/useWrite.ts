import type { BaseError } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";

type Hash = `0x${string}`;

function isRevert(error: unknown): boolean {
  const walk = (error as BaseError)?.walk;
  if (typeof walk !== "function") return false;
  return !!walk.call(error, (e: unknown) => (e as { name?: string })?.name === "ContractFunctionRevertedError");
}

/**
 * Sends a contract write through the user's wallet, but estimates gas and fees first with the
 * app's own RPC list. Wallets then only need to sign and broadcast, so a slow or rate-limited RPC
 * configured inside the wallet is far less likely to break the flow. A genuine revert found
 * during estimation is reported right away, before the wallet even opens.
 */
export function useWrite() {
  const { address } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async function write(params: any): Promise<Hash> {
    if (!publicClient || !address) return writeContractAsync(params);

    let gas: bigint;
    let fees: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint };
    try {
      [gas, fees] = await Promise.all([
        publicClient.estimateContractGas({ ...params, account: address }),
        publicClient.estimateFeesPerGas(),
      ]);
    } catch (error) {
      if (isRevert(error)) throw error;
      return writeContractAsync(params); // our RPCs are struggling too: let the wallet estimate
    }

    return writeContractAsync({
      ...params,
      gas: (gas * 125n) / 100n,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    });
  };
}
