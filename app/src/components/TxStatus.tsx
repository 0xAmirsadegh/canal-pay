import { txUrl } from "../format";

type Props = {
  tx: { hash?: string; signing: boolean; confirming: boolean; done: boolean; error?: string };
  doneText?: string;
  signingText?: string;
};

/** One-line status for a transaction: wallet prompt → confirming → done / error. */
export function TxStatus({ tx, doneText = "Confirmed.", signingText = "Confirm in your wallet…" }: Props) {
  if (tx.error) return <p className="tx tx-error">{tx.error}</p>;
  if (tx.signing) return <p className="tx">{signingText}</p>;
  const link = tx.hash ? (
    <a href={txUrl(tx.hash)} target="_blank" rel="noreferrer">
      view tx
    </a>
  ) : null;
  if (tx.confirming) return <p className="tx">Confirming on Base Sepolia… {link}</p>;
  if (tx.done) return <p className="tx tx-ok">{doneText} {link}</p>;
  return null;
}
