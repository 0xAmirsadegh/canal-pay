import { useEffect, useState } from "react";
import { useWaitForTransactionReceipt } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "./format";

type Hash = `0x${string}`;

/**
 * Tracks one transaction from "waiting for wallet" to "confirmed" and refreshes
 * every on-chain read once it lands.
 */
export function useTx() {
  const queryClient = useQueryClient();
  const [hash, setHash] = useState<Hash>();
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string>();
  const receipt = useWaitForTransactionReceipt({ hash });

  useEffect(() => {
    // Artwork never changes, so it's kept; every other on-chain read is refreshed.
    if (receipt.isSuccess) queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
  }, [receipt.isSuccess, queryClient]);

  useEffect(() => {
    if (receipt.isError) setError(errorMessage(receipt.error));
  }, [receipt.isError, receipt.error]);

  async function run(send: () => Promise<Hash>) {
    setError(undefined);
    setHash(undefined);
    setSigning(true);
    try {
      const h = await send();
      setHash(h);
      return h;
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSigning(false);
    }
  }

  const reverted = receipt.isSuccess && receipt.data?.status === "reverted";

  return {
    run,
    hash,
    signing,
    confirming: !!hash && receipt.isLoading,
    busy: signing || (!!hash && receipt.isLoading),
    done: receipt.isSuccess && !reverted,
    error: reverted ? "Transaction reverted." : error,
  };
}
