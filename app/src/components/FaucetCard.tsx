import { useState } from "react";
import { useAccount } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { ADDRESSES, TOKENS } from "../contracts";
import { duration, fmt, fmtEth, txUrl } from "../format";
import { useNow } from "../useNow";
import { useWallet } from "../useCanal";
import { AddTokenButton } from "./AddTokenButton";
import { WalletButton } from "./Header";

/** Free test cUSD plus a little gas, sent by our relayer: a brand-new wallet can pay right away. */
export function FaucetCard({ compact = false }: { compact?: boolean }) {
  const { address, isConnected } = useAccount();
  const wallet = useWallet(address);
  const queryClient = useQueryClient();
  const now = Math.floor(useNow(1000) / 1000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [hash, setHash] = useState<string>();

  const wait = wallet.nextClaimAt - now;

  async function claim() {
    if (!address) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await fetch("/api/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const body = (await res.json()) as { hash?: string; error?: string };
      if (!res.ok || !body.hash) throw new Error(body.error ?? "The faucet could not send cUSD right now.");
      setHash(body.hash);
      // Balances refresh once the relayed transaction lands (a few seconds on Base).
      setTimeout(() => queryClient.invalidateQueries(), 4_000);
      setTimeout(() => queryClient.invalidateQueries(), 9_000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={compact ? "faucet faucet-compact" : "card"}>
      {!compact && (
        <header className="card-head">
          <h3>Get test money</h3>
          <p className="muted">
            {fmt(wallet.faucetAmount, 6, 0)} cUSD and a little test ETH for gas, free once a day. Our relayer pays the
            fee, so an empty wallet works.
          </p>
        </header>
      )}
      {!isConnected ? (
        <div className="connect-box">
          <WalletButton />
        </div>
      ) : (
        <div className="faucet-body">
          <dl className="balances">
            {TOKENS.map((t) => (
              <div key={t.symbol}>
                <dt>{t.symbol}</dt>
                <dd>{fmt(wallet.balanceOf(t.address))}</dd>
              </div>
            ))}
            <div>
              <dt>ETH (gas)</dt>
              <dd>{fmtEth(wallet.eth)}</dd>
            </div>
          </dl>
          <button className="btn btn-primary" onClick={claim} disabled={busy || wait > 0}>
            {busy ? "Sending…" : wait > 0 ? `Next top-up in ${duration(wait)}` : `Get ${fmt(wallet.faucetAmount, 6, 0)} cUSD + gas`}
          </button>
          {hash && (
            <p className="tx tx-ok">
              cUSD on its way.{" "}
              <a href={txUrl(hash)} target="_blank" rel="noreferrer">
                view tx
              </a>
            </p>
          )}
          {error && <p className="tx tx-error">{error}</p>}
          {!compact && (
            <>
              <AddTokenButton address={ADDRESSES.usd} symbol="cUSD" />
              <p className="muted small">
                Want to try real test stablecoins? Get USDC or EURC on Base Sepolia from{" "}
                <a href="https://faucet.circle.com/" target="_blank" rel="noreferrer">
                  Circle's faucet
                </a>
                ; the gateway accepts both.
              </p>
            </>
          )}
        </div>
      )}
    </article>
  );
}
