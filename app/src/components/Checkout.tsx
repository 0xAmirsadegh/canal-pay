import { useEffect, useMemo, useState } from "react";
import { parseSignature, type PublicClient } from "viem";
import { useAccount, usePublicClient, useReadContracts, useSignTypedData } from "wagmi";
import {
  ADDRESSES,
  CHAIN_ID,
  DEMO_MERCHANT,
  INVOICE_DOMAIN,
  INVOICE_TYPES,
  PERMIT_TYPES,
  ZERO,
  erc20Abi,
  gateway,
  tokenInfo,
  type Address,
} from "../contracts";
import { addressUrl, dateTime, duration, fmt, shortAddress } from "../format";
import { decodeLink, paymentIdOf, toInvoice, type PaymentLink } from "../link";
import { useNow } from "../useNow";
import { useTx } from "../useTx";
import { useWrite } from "../useWrite";
import { useWallet, type MerchantProfile, type Payment } from "../useCanal";
import { FaucetCard } from "./FaucetCard";
import { WalletButton } from "./Header";
import { TxStatus } from "./TxStatus";

export function Checkout({ data }: { data: string }) {
  const link = useMemo(() => decodeLink(data), [data]);
  return (
    <main className="checkout-page">
      <a className="back" href="#/">
        ← Canal
      </a>
      {link ? (
        <CheckoutCard link={link} />
      ) : (
        <div className="checkout card">
          <h1 className="checkout-title">This payment link is broken</h1>
          <p className="muted">It may have been cut off when it was copied. Ask the merchant to send it again.</p>
        </div>
      )}
      <p className="powered muted small">
        Secured by the Canal gateway on Base Sepolia ·{" "}
        <a href={addressUrl(ADDRESSES.gateway)} target="_blank" rel="noreferrer">
          contract
        </a>
      </p>
    </main>
  );
}

/** EIP-712 domain of a token's permit: EIP-5267 when the token supports it, otherwise name() + version(). */
async function permitDomain(client: PublicClient, token: Address) {
  try {
    const d = await client.readContract({ address: token, abi: erc20Abi, functionName: "eip712Domain" });
    return { name: d[1], version: d[2], chainId: Number(d[3]), verifyingContract: d[4] };
  } catch {
    const [name, version] = await Promise.all([
      client.readContract({ address: token, abi: erc20Abi, functionName: "name" }),
      client.readContract({ address: token, abi: erc20Abi, functionName: "version" }).catch(() => "1"),
    ]);
    return { name, version, chainId: CHAIN_ID, verifyingContract: token };
  }
}

/**
 * Verifies the merchant's signature in the browser, independent of the invoice's status, so a paid
 * or expired invoice still shows who signed it. Works for EOAs and ERC-1271 smart-wallet signers.
 */
function useSignatureCheck(link: PaymentLink, signer: Address | undefined): boolean | undefined {
  const client = usePublicClient();
  const [ok, setOk] = useState<boolean>();
  useEffect(() => {
    if (!client || !signer) return;
    let live = true;
    client
      .verifyTypedData({
        address: signer,
        domain: INVOICE_DOMAIN,
        types: INVOICE_TYPES,
        primaryType: "Invoice",
        message: toInvoice(link),
        signature: link.signature,
      })
      .then((valid) => live && setOk(valid))
      .catch(() => live && setOk(false));
    return () => {
      live = false;
    };
  }, [client, signer, link]);
  return signer && signer !== ZERO ? ok : signer === ZERO ? false : undefined;
}

function CheckoutCard({ link }: { link: PaymentLink }) {
  const { address, isConnected, chainId } = useAccount();
  const client = usePublicClient();
  const write = useWrite();
  const { signTypedDataAsync } = useSignTypedData();
  const tx = useTx();
  const approveTx = useTx();
  const now = Math.floor(useNow(1000) / 1000);
  const wallet = useWallet(address);

  const invoice = useMemo(() => toInvoice(link), [link]);
  const paymentId = useMemo(() => paymentIdOf(invoice.merchant, invoice.orderId), [invoice]);
  const token = tokenInfo(link.token);
  const symbol = token?.symbol ?? "tokens";
  const decimals = token?.decimals ?? 6;

  const reads = useReadContracts({
    contracts: [
      { ...gateway, functionName: "merchantOf", args: [invoice.merchant] },
      { ...gateway, functionName: "checkInvoice", args: [invoice, link.signature] },
      { ...gateway, functionName: "paymentOf", args: [paymentId] },
      { address: link.token, abi: erc20Abi, functionName: "allowance", args: [address ?? invoice.merchant, ADDRESSES.gateway] },
    ],
    query: { refetchInterval: 10_000 },
  });
  const merchant = reads.data?.[0]?.result as MerchantProfile | undefined;
  const check = reads.data?.[1]?.result as readonly [boolean, string] | undefined;
  const payment = reads.data?.[2]?.result as Payment | undefined;
  const allowance = address ? ((reads.data?.[3]?.result as bigint | undefined) ?? 0n) : 0n;

  const paid = payment?.status === 1;
  const cancelled = payment?.status === 2;
  const expired = now > link.expiresAt;
  const balance = wallet.balanceOf(link.token);
  const short = address ? (balance < link.amount ? link.amount - balance : 0n) : 0n;
  const ready = isConnected && chainId === CHAIN_ID && !!check?.[0] && !paid;
  const signatureOk = useSignatureCheck(link, merchant?.signer);

  async function pay() {
    if (!address || !client) return;
    await tx.run(async () => {
      if (allowance >= link.amount) {
        return write({ ...gateway, functionName: "pay", args: [invoice, link.signature] });
      }
      // One free signature (EIP-2612 permit) + one transaction: no separate approval.
      const [domain, nonce] = await Promise.all([
        permitDomain(client, link.token),
        client.readContract({ address: link.token, abi: erc20Abi, functionName: "nonces", args: [address] }),
      ]);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
      const signature = await signTypedDataAsync({
        domain,
        types: PERMIT_TYPES,
        primaryType: "Permit",
        message: { owner: address, spender: ADDRESSES.gateway, value: link.amount, nonce, deadline },
      });
      const { r, s, v, yParity } = parseSignature(signature);
      const vNum = v !== undefined ? Number(v) : yParity + 27;
      return write({
        ...gateway,
        functionName: "payWithPermit",
        args: [invoice, link.signature, deadline, vNum, r, s],
      });
    });
  }

  async function approve() {
    await approveTx.run(() =>
      write({ address: link.token, abi: erc20Abi, functionName: "approve", args: [ADDRESSES.gateway, link.amount] }),
    );
  }

  return (
    <div className="checkout card">
      <section className="checkout-summary">
        <p className="eyebrow">Pay {merchant?.name ?? shortAddress(link.merchant)}</p>
        <p className="checkout-amount">
          {fmt(link.amount, decimals)} <span>{symbol}</span>
        </p>
        {link.memo && <p className="checkout-memo">{link.memo}</p>}
        <dl className="facts">
          <div>
            <dt>Merchant</dt>
            <dd>
              <a href={addressUrl(link.merchant)} target="_blank" rel="noreferrer">
                {merchant?.name ?? shortAddress(link.merchant)}
              </a>
            </dd>
          </div>
          <div>
            {paid ? (
              <>
                <dt>Status</dt>
                <dd className="ok">Paid</dd>
              </>
            ) : cancelled ? (
              <>
                <dt>Status</dt>
                <dd className="bad">Cancelled</dd>
              </>
            ) : (
              <>
                <dt>{expired ? "Expired" : "Expires in"}</dt>
                <dd>{expired ? dateTime(link.expiresAt) : duration(link.expiresAt - now)}</dd>
              </>
            )}
          </div>
          <div className="wide">
            <dt>Signed invoice</dt>
            <dd className={signatureOk === undefined ? "" : signatureOk ? "ok" : "bad"}>
              {signatureOk === undefined
                ? "Checking…"
                : signatureOk
                  ? "✓ Signed by the merchant; amount and memo can't be changed"
                  : "✗ Not signed by this merchant's current key"}
            </dd>
          </div>
          {!token && (
            <div className="wide">
              <dt>Token</dt>
              <dd className="break mono">{link.token}</dd>
            </div>
          )}
        </dl>
      </section>

      <section className="checkout-pay">
        {paid && payment ? (
          <Receipt payment={payment} me={address} hash={tx.hash} decimals={decimals} symbol={symbol} demo={invoice.merchant === DEMO_MERCHANT} orderId={invoice.orderId} />
        ) : cancelled ? (
          <p className="result result-no">The merchant cancelled this invoice. Nothing was charged.</p>
        ) : check && !check[0] ? (
          <p className="result result-no">This invoice can't be paid: {check[1].toLowerCase()}.</p>
        ) : !isConnected ? (
          <div className="connect-box">
            <p className="muted">Connect a wallet on Base Sepolia to pay.</p>
            <WalletButton />
          </div>
        ) : chainId !== CHAIN_ID ? (
          <WalletButton />
        ) : short > 0n ? (
          <div className="pay-short">
            <p>
              You need {fmt(short, decimals)} more {symbol}.
            </p>
            {link.token === ADDRESSES.usd ? (
              <FaucetCard compact />
            ) : (
              token?.faucetUrl && (
                <a className="btn btn-ghost" href={token.faucetUrl} target="_blank" rel="noreferrer">
                  Get test {symbol} from Circle
                </a>
              )
            )}
          </div>
        ) : (
          <div className="pay-box">
            <button className="btn btn-primary btn-block btn-lg" onClick={pay} disabled={!ready || tx.busy}>
              {tx.busy ? "Paying…" : `Pay ${fmt(link.amount, decimals)} ${symbol}`}
            </button>
            <p className="muted small">
              {allowance >= link.amount
                ? "One transaction."
                : "You'll sign a free permit for this exact amount, then confirm one transaction. No open-ended approval."}
            </p>
            <TxStatus tx={tx} signingText="Sign the permit, then confirm the payment…" doneText="Paid." />
            {allowance < link.amount && !tx.busy && (
              <button className="link-btn inline" onClick={approve} disabled={approveTx.busy}>
                {approveTx.busy ? "Approving…" : "Wallet can't sign permits? Approve first, then pay"}
              </button>
            )}
            <TxStatus tx={approveTx} doneText="Approved. Now press Pay." />
          </div>
        )}
      </section>
    </div>
  );
}

function Receipt(props: {
  payment: Payment;
  me?: Address;
  hash?: string;
  decimals: number;
  symbol: string;
  demo: boolean;
  orderId: `0x${string}`;
}) {
  const { payment, me, hash, decimals, symbol, demo, orderId } = props;
  const mine = !!me && payment.payer.toLowerCase() === me.toLowerCase();
  return (
    <div className="receipt">
      <p className="receipt-check" aria-hidden="true">
        ✓
      </p>
      <p className="receipt-title">Paid</p>
      <p className="muted">
        {fmt(payment.amount, decimals)} {symbol} on {dateTime(Number(payment.paidAt))} by{" "}
        {mine ? "you" : (
          <a href={addressUrl(payment.payer)} target="_blank" rel="noreferrer">
            {shortAddress(payment.payer)}
          </a>
        )}
        .
      </p>
      {payment.refunded > 0n && (
        <p className="tx">
          Refunded {fmt(payment.refunded, decimals)} {symbol} to the payer.
        </p>
      )}
      {hash && (
        <TxStatus tx={{ hash, signing: false, confirming: false, done: true }} doneText="Payment confirmed." />
      )}
      {demo && <Fulfilment orderId={orderId} />}
    </div>
  );
}

/** The demo store's server confirms the payment on-chain, then delivers the order. */
function Fulfilment({ orderId }: { orderId: `0x${string}` }) {
  const [licence, setLicence] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let stop = false;
    let tries = 0;
    async function poll() {
      try {
        const res = await fetch(`/api/order?id=${orderId}`);
        const body = (await res.json()) as { paid?: boolean; licence?: string; error?: string };
        if (stop) return;
        if (body.paid && body.licence) return setLicence(body.licence);
        if (!res.ok) setError(body.error);
      } catch {
        if (!stop) setError("Could not reach the store.");
      }
      if (!stop && ++tries < 10) setTimeout(poll, 3_000);
    }
    poll();
    return () => {
      stop = true;
    };
  }, [orderId]);

  return (
    <div className="fulfilment">
      <p className="fulfilment-head">Order delivered by the store</p>
      {licence ? (
        <>
          <p className="muted small">The store's server read isPaid() from the gateway, then issued your licence key:</p>
          <p className="licence mono">{licence}</p>
        </>
      ) : (
        <p className="muted small">{error ?? "The store's server is checking the payment on-chain…"}</p>
      )}
    </div>
  );
}
