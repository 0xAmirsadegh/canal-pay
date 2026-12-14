import { useEffect, useMemo, useState } from "react";
import { isAddress, parseUnits, getAddress } from "viem";
import { useAccount, useReadContracts, useSignTypedData } from "wagmi";
import {
  DEMO_MERCHANT,
  INVOICE_DOMAIN,
  INVOICE_TYPES,
  TOKENS,
  gateway,
  tokenInfo,
  type Address,
  type Hex,
} from "../contracts";
import { addressUrl, dateTime, duration, fmt, shortAddress } from "../format";
import { MAX_MEMO, checkoutUrl, encodeLink, paymentIdOf, randomSalt, toInvoice } from "../link";
import { useMerchant, type Payment } from "../useCanal";
import { useNow } from "../useNow";
import { useTx } from "../useTx";
import { useWrite } from "../useWrite";
import { WalletButton } from "./Header";
import { TxStatus } from "./TxStatus";

// ---------------------------------------------------------------------------
// Links created in this browser. The chain only knows order ids; the memo and the link itself
// are kept locally so the merchant can copy, track or cancel them. Losing this list loses
// nothing on-chain.
// ---------------------------------------------------------------------------

type SavedLink = {
  orderId: Hex;
  memo: string;
  amount: string;
  token: Address;
  expiresAt: number;
  url: string;
  createdAt: number;
};

const storageKey = (merchant: Address) => `canal-links-${merchant.toLowerCase()}`;

function loadLinks(merchant: Address): SavedLink[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey(merchant)) ?? "[]") as SavedLink[];
  } catch {
    return [];
  }
}

function saveLinks(merchant: Address, links: SavedLink[]) {
  try {
    localStorage.setItem(storageKey(merchant), JSON.stringify(links.slice(0, 50)));
  } catch {
    // Storage can be unavailable (private mode); links still work, they just aren't remembered.
  }
}

// ---------------------------------------------------------------------------

export function Dashboard({ viewAddress }: { viewAddress?: string }) {
  const { address } = useAccount();
  const viewing = viewAddress && isAddress(viewAddress) ? getAddress(viewAddress) : address;
  const isOwner = !!address && !!viewing && viewing.toLowerCase() === address.toLowerCase();
  const merchant = useMerchant(viewing);
  const [links, setLinks] = useState<SavedLink[]>([]);

  useEffect(() => {
    if (viewing) setLinks(loadLinks(viewing));
  }, [viewing]);

  function addLink(link: SavedLink) {
    if (!viewing) return;
    const next = [link, ...links];
    setLinks(next);
    saveLinks(viewing, next);
  }

  return (
    <main className="dashboard">
      <header className="section-head">
        <p className="eyebrow">Merchant dashboard</p>
        <h1 className="dash-title">
          {merchant.registered ? merchant.profile!.name : isOwner || !viewing ? "Accept stablecoin payments" : "Merchant"}
        </h1>
        {viewing && !isOwner && (
          <p className="notice">
            Read-only view of {merchant.profile?.name ?? shortAddress(viewing)}. Every payment, refund and balance
            below is read from the gateway contract, so anyone can audit it.{" "}
            {address ? null : "Connect a wallet to open your own dashboard."}
          </p>
        )}
      </header>

      {!viewing ? (
        <div className="card connect-box">
          <p className="muted">Connect a wallet to register as a merchant, or look at the demo store's live dashboard.</p>
          <div className="row">
            <WalletButton />
            <a className="btn btn-ghost" href={`#/dashboard/${DEMO_MERCHANT}`}>
              View the demo store
            </a>
          </div>
        </div>
      ) : merchant.isLoading ? (
        <p className="muted">Loading…</p>
      ) : !merchant.registered ? (
        isOwner ? (
          <Register me={address!} />
        ) : (
          <p className="empty">This address isn't registered as a merchant.</p>
        )
      ) : (
        <>
          <Profile merchant={viewing} profile={merchant.profile!} count={merchant.paymentCount} />
          <div className="two-col">
            <Balances merchant={viewing} balances={merchant.balances} canWithdraw={isOwner} payout={merchant.profile!.payout} />
            {isOwner ? (
              <CreateLink
                merchant={viewing}
                canSign={merchant.profile!.signer.toLowerCase() === address!.toLowerCase()}
                signer={merchant.profile!.signer}
                onCreated={addLink}
              />
            ) : (
              <article className="card muted-card">
                <h3>How this store gets paid</h3>
                <p className="muted">
                  Its server signs an invoice for each order (no gas). Customers pay the invoice in one transaction,
                  and the funds land here until the store withdraws or refunds them.
                </p>
              </article>
            )}
          </div>
          {isOwner && links.length > 0 && <Links merchant={viewing} links={links} />}
          <Payments merchant={viewing} payments={merchant.payments} count={merchant.paymentCount} canRefund={isOwner} links={links} />
        </>
      )}
    </main>
  );
}

function Register({ me }: { me: Address }) {
  const write = useWrite();
  const tx = useTx();
  const [name, setName] = useState("");
  const [payout, setPayout] = useState<string>(me);
  const valid = name.trim().length > 0 && new TextEncoder().encode(name.trim()).length <= 32 && isAddress(payout);

  return (
    <article className="card narrow">
      <header className="card-head">
        <h3>Register your store</h3>
        <p className="muted">
          One transaction, no approval from anyone. Your wallet signs invoices; payments are credited to you and only
          you can withdraw them.
        </p>
      </header>
      <label className="field">
        <span className="field-label">Store name</span>
        <input className="text-input" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="Northwind Coffee" />
      </label>
      <label className="field">
        <span className="field-label">Payout address</span>
        <input className="text-input mono" value={payout} onChange={(e) => setPayout(e.target.value.trim())} />
        <span className="muted small">Withdrawals go here. Your own wallet by default.</span>
      </label>
      <button
        className="btn btn-primary"
        disabled={!valid || tx.busy}
        onClick={() =>
          tx.run(() =>
            write({ ...gateway, functionName: "registerMerchant", args: [name.trim(), getAddress(payout), me] }),
          )
        }
      >
        {tx.busy ? "Registering…" : "Register"}
      </button>
      <TxStatus tx={tx} doneText="Registered. Your dashboard is loading." />
    </article>
  );
}

function Profile({ merchant, profile, count }: { merchant: Address; profile: { payout: Address; signer: Address; registeredAt: bigint }; count: number }) {
  return (
    <dl className="profile">
      <div>
        <dt>Merchant</dt>
        <dd>
          <a href={addressUrl(merchant)} target="_blank" rel="noreferrer">
            {shortAddress(merchant)}
          </a>
        </dd>
      </div>
      <div>
        <dt>Payout</dt>
        <dd>
          <a href={addressUrl(profile.payout)} target="_blank" rel="noreferrer">
            {shortAddress(profile.payout)}
          </a>
        </dd>
      </div>
      <div>
        <dt>Invoice signer</dt>
        <dd>
          <a href={addressUrl(profile.signer)} target="_blank" rel="noreferrer">
            {shortAddress(profile.signer)}
          </a>
        </dd>
      </div>
      <div>
        <dt>Payments</dt>
        <dd>{count}</dd>
      </div>
    </dl>
  );
}

function Balances(props: {
  merchant: Address;
  balances: { token: (typeof TOKENS)[number]; amount: bigint }[];
  canWithdraw: boolean;
  payout: Address;
}) {
  const write = useWrite();
  const tx = useTx();
  const [pending, setPending] = useState<string>();

  return (
    <article className="card">
      <header className="card-head">
        <h3>Balance</h3>
        <p className="muted">
          Held by the gateway for this merchant. Only the merchant can move it: to its payout address, or back to a
          customer as a refund.
        </p>
      </header>
      <ul className="balance-list">
        {props.balances.map(({ token, amount }) => (
          <li key={token.symbol}>
            <span className="bal-amount">
              {fmt(amount)} <span>{token.symbol}</span>
            </span>
            {props.canWithdraw && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={amount === 0n || tx.busy}
                onClick={() => {
                  setPending(token.symbol);
                  tx.run(() => write({ ...gateway, functionName: "withdraw", args: [token.address, amount] }));
                }}
              >
                {tx.busy && pending === token.symbol ? "Withdrawing…" : "Withdraw"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {props.canWithdraw && (
        <p className="muted small">Withdrawals go to {shortAddress(props.payout)}.</p>
      )}
      <TxStatus tx={tx} doneText="Withdrawn." />
    </article>
  );
}

const EXPIRY_OPTIONS = [
  { label: "1 hour", seconds: 3600 },
  { label: "24 hours", seconds: 86400 },
  { label: "7 days", seconds: 7 * 86400 },
];

function CreateLink(props: { merchant: Address; canSign: boolean; signer: Address; onCreated: (link: SavedLink) => void }) {
  const { signTypedDataAsync } = useSignTypedData();
  const [amount, setAmount] = useState("");
  const [tokenAddress, setTokenAddress] = useState<Address>(TOKENS[0].address);
  const [memo, setMemo] = useState("");
  const [ttl, setTtl] = useState(EXPIRY_OPTIONS[1].seconds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);

  const token = tokenInfo(tokenAddress)!;
  let value: bigint | undefined;
  try {
    value = amount ? parseUnits(amount, token.decimals) : undefined;
  } catch {
    value = undefined;
  }
  const valid = !!value && value > 0n && memo.trim().length > 0 && memo.length <= MAX_MEMO;

  async function create() {
    if (!value) return;
    setBusy(true);
    setError(undefined);
    setCopied(false);
    try {
      const unsigned = {
        merchant: props.merchant,
        token: tokenAddress,
        amount: value,
        expiresAt: Math.floor(Date.now() / 1000) + ttl,
        memo: memo.trim(),
        salt: randomSalt(),
      };
      const invoice = toInvoice(unsigned);
      const signature = await signTypedDataAsync({
        domain: INVOICE_DOMAIN,
        types: INVOICE_TYPES,
        primaryType: "Invoice",
        message: invoice,
      });
      const link = checkoutUrl(encodeLink({ ...unsigned, signature }));
      setUrl(link);
      props.onCreated({
        orderId: invoice.orderId,
        memo: unsigned.memo,
        amount: value.toString(),
        token: tokenAddress,
        expiresAt: unsigned.expiresAt,
        url: link,
        createdAt: Math.floor(Date.now() / 1000),
      });
    } catch (e) {
      const msg = (e as Error).message ?? "";
      setError(/reject|denied/i.test(msg) ? "Signature cancelled in wallet." : msg.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card">
      <header className="card-head">
        <h3>Create a payment link</h3>
        <p className="muted">Your wallet signs the invoice. No transaction, no gas.</p>
      </header>
      {!props.canSign ? (
        <p className="result result-no">
          Invoices for this store are signed by {shortAddress(props.signer)}. Connect that wallet to create links.
        </p>
      ) : (
        <>
          <div className="field">
            <span className="field-label">Amount</span>
            <div className="input-row">
              <input inputMode="decimal" placeholder="25.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", "."))} aria-label="Amount" />
              <select className="token-select" value={tokenAddress} onChange={(e) => setTokenAddress(e.target.value as Address)} aria-label="Token">
                {TOKENS.map((t) => (
                  <option key={t.symbol} value={t.address}>
                    {t.symbol}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="field">
            <span className="field-label">
              What it's for <span className="muted small">{memo.length}/{MAX_MEMO}</span>
            </span>
            <input className="text-input" value={memo} maxLength={MAX_MEMO} onChange={(e) => setMemo(e.target.value)} placeholder="Invoice #1042, logo design" />
          </label>
          <label className="field">
            <span className="field-label">Valid for</span>
            <select className="text-input" value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.seconds} value={o.seconds}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" onClick={create} disabled={!valid || busy}>
            {busy ? "Sign in your wallet…" : "Sign and create link"}
          </button>
          {error && <p className="tx tx-error">{error}</p>}
          {url && (
            <div className="link-out">
              <input className="text-input mono" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Payment link" />
              <div className="row">
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false));
                  }}
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
                <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noreferrer">
                  Open checkout
                </a>
              </div>
            </div>
          )}
        </>
      )}
    </article>
  );
}

function Links({ merchant, links }: { merchant: Address; links: SavedLink[] }) {
  const now = Math.floor(useNow(5000) / 1000);
  const write = useWrite();
  const tx = useTx();
  const [pending, setPending] = useState<string>();
  const ids = useMemo(() => links.map((l) => paymentIdOf(merchant, l.orderId)), [links, merchant]);
  const { data } = useReadContracts({
    contracts: ids.map((id) => ({ ...gateway, functionName: "paymentOf" as const, args: [id] as const })),
    query: { refetchInterval: 15_000 },
  });

  return (
    <section className="section-tight">
      <h2 className="sub-title">Your links</h2>
      <ul className="rows">
        {links.map((l, i) => {
          const status = (data?.[i]?.result as Payment | undefined)?.status ?? 0;
          const token = tokenInfo(l.token);
          const expired = now > l.expiresAt;
          const label = status === 1 ? "Paid" : status === 2 ? "Cancelled" : expired ? "Expired" : `Open · ${duration(l.expiresAt - now)} left`;
          const tone = status === 1 ? "badge-ok" : status === 2 || expired ? "badge-off" : "badge-open";
          return (
            <li key={l.orderId} className="row-item">
              <div className="row-main">
                <p className="row-title">{l.memo}</p>
                <p className="muted small">
                  {fmt(BigInt(l.amount), token?.decimals ?? 6)} {token?.symbol} · created {dateTime(l.createdAt)}
                </p>
              </div>
              <span className={`badge ${tone}`}>{label}</span>
              <div className="row-actions">
                <a className="link-btn inline" href={l.url} target="_blank" rel="noreferrer">
                  Open
                </a>
                {status === 0 && !expired && (
                  <button
                    className="link-btn inline danger"
                    disabled={tx.busy}
                    onClick={() => {
                      setPending(l.orderId);
                      tx.run(() => write({ ...gateway, functionName: "cancelInvoice", args: [l.orderId] }));
                    }}
                  >
                    {tx.busy && pending === l.orderId ? "Cancelling…" : "Cancel"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <TxStatus tx={tx} doneText="Link cancelled. It can no longer be paid." />
    </section>
  );
}

function Payments(props: { merchant: Address; payments: Payment[]; count: number; canRefund: boolean; links: SavedLink[] }) {
  const memos = useMemo(() => new Map(props.links.map((l) => [l.orderId.toLowerCase(), l.memo])), [props.links]);
  return (
    <section className="section-tight">
      <h2 className="sub-title">
        Payments <span className="muted">{props.count > props.payments.length ? `latest ${props.payments.length} of ${props.count}` : ""}</span>
      </h2>
      {props.payments.length === 0 ? (
        <p className="empty">No payments yet. Share a link, or buy something from the demo store.</p>
      ) : (
        <ul className="rows">
          {props.payments.map((p) => (
            <PaymentRow key={p.orderId} payment={p} memo={memos.get(p.orderId.toLowerCase())} canRefund={props.canRefund} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PaymentRow({ payment, memo, canRefund }: { payment: Payment; memo?: string; canRefund: boolean }) {
  const write = useWrite();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const token = tokenInfo(payment.token);
  const decimals = token?.decimals ?? 6;
  const refundable = payment.amount - payment.refunded;
  const [amount, setAmount] = useState(() => fmt(refundable, decimals, 6).replace(/,/g, ""));

  let value: bigint | undefined;
  try {
    value = parseUnits(amount || "0", decimals);
  } catch {
    value = undefined;
  }

  return (
    <li className="row-item">
      <div className="row-main">
        <p className="row-title">{memo ?? <span className="mono">Order {payment.orderId.slice(0, 10)}…</span>}</p>
        <p className="muted small">
          {dateTime(Number(payment.paidAt))} · from{" "}
          <a href={addressUrl(payment.payer)} target="_blank" rel="noreferrer">
            {shortAddress(payment.payer)}
          </a>{" "}
          · fee {fmt(payment.fee, decimals)}
        </p>
      </div>
      <div className="row-amount">
        <p>
          {fmt(payment.amount, decimals)} <span>{token?.symbol}</span>
        </p>
        {payment.refunded > 0n && (
          <p className="muted small">
            refunded {fmt(payment.refunded, decimals)}
          </p>
        )}
      </div>
      {canRefund && refundable > 0n && (
        <div className="row-actions">
          {!open ? (
            <button className="link-btn inline" onClick={() => setOpen(true)}>
              Refund
            </button>
          ) : (
            <div className="refund-box">
              <div className="input-row">
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", "."))} aria-label="Refund amount" />
                <span className="unit">{token?.symbol}</span>
              </div>
              <button
                className="btn btn-ghost btn-sm"
                disabled={!value || value === 0n || value > refundable || tx.busy}
                onClick={() => tx.run(() => write({ ...gateway, functionName: "refund", args: [payment.orderId, value!] }))}
              >
                {tx.busy ? "Refunding…" : "Send refund"}
              </button>
            </div>
          )}
          <TxStatus tx={tx} doneText="Refunded to the customer." />
        </div>
      )}
    </li>
  );
}
