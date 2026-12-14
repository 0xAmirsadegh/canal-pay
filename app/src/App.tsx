import { useEffect, useState, type ReactNode } from "react";
import { ADDRESSES, DEMO_MERCHANT, DEPLOYED, REPO_URL } from "./contracts";
import { addressUrl, fmt, shortAddress } from "./format";
import { useStats } from "./useCanal";
import { Header } from "./components/Header";
import { FaucetCard } from "./components/FaucetCard";
import { Store } from "./components/Store";
import { Checkout } from "./components/Checkout";
import { Dashboard } from "./components/Dashboard";

/** Hash routes: #/pay/<link> (checkout), #/dashboard[/<merchant>], anything else is the landing page. */
function useRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  if (hash.startsWith("#/pay/")) return { page: "pay" as const, arg: hash.slice("#/pay/".length) };
  if (hash.startsWith("#/dashboard")) return { page: "dashboard" as const, arg: hash.split("/")[2] };
  return { page: "home" as const, arg: hash.startsWith("#") && hash.length > 1 && !hash.startsWith("#/") ? hash.slice(1) : undefined };
}

export default function App() {
  const route = useRoute();

  // In-page anchors (#store, #how) still scroll after switching back from another route.
  useEffect(() => {
    if (route.page === "home" && route.arg) document.getElementById(route.arg)?.scrollIntoView();
    else if (route.page !== "home") window.scrollTo({ top: 0 });
  }, [route.page, route.arg]);

  if (route.page === "pay") {
    return (
      <div className="page">
        <Header />
        <Checkout data={route.arg} />
      </div>
    );
  }

  return (
    <div className="page">
      <Header />
      {!DEPLOYED && <p className="notice">Contracts are not deployed yet: addresses are filled in after deployment.</p>}
      {route.page === "dashboard" ? <Dashboard viewAddress={route.arg} /> : <Home />}
      <Footer />
    </div>
  );
}

function Home() {
  const stats = useStats();
  return (
    <main>
      <section className="hero">
        <HeroArt />
        <p className="eyebrow">Stablecoin payments · Live demo on Base Sepolia</p>
        <h1>Get paid in stablecoins.</h1>
        <p className="lead">
          Canal is a payment gateway on-chain. Merchants sign invoices for free; customers pay in one transaction with
          cUSD, USDC or EURC; funds settle in seconds into a balance only the merchant controls, with refunds built in.
        </p>
        <div className="hero-actions">
          <a className="btn btn-primary" href="#store">
            Try the demo store
          </a>
          <a className="btn btn-ghost" href="#/dashboard">
            Open a merchant dashboard
          </a>
        </div>
        <dl className="hero-stats">
          <div>
            <dt>Payments settled</dt>
            <dd>{stats.totalPayments.toString()}</dd>
          </div>
          <div>
            <dt>Volume</dt>
            <dd>
              {fmt(stats.volume, 6, 0)} <span>USD-equiv.</span>
            </dd>
          </div>
          <div>
            <dt>Fee</dt>
            <dd>
              {(stats.feeBps / 100).toFixed(1)}% <span>capped at 1%</span>
            </dd>
          </div>
          <div>
            <dt>Checkout</dt>
            <dd>
              1 <span>transaction</span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="flow" aria-label="How a payment flows">
        <ol>
          <li>
            <span className="lc-step">Merchant signs</span>
            <span className="lc-note">An EIP-712 invoice: amount, token, order, expiry. No gas.</span>
          </li>
          <li>
            <span className="lc-step">Customer opens the link</span>
            <span className="lc-note">The checkout verifies the signature before anything is paid.</span>
          </li>
          <li>
            <span className="lc-step">Pays in one transaction</span>
            <span className="lc-note">A permit replaces the separate approval. Each invoice pays once.</span>
          </li>
          <li>
            <span className="lc-step">Merchant settles</span>
            <span className="lc-note">Withdraw to a payout address, or refund the customer, any time.</span>
          </li>
        </ol>
      </section>

      <section className="section" id="try">
        <div className="section-head">
          <p className="eyebrow">Step 1</p>
          <h2>Get test money</h2>
          <p className="muted">Then buy something from the store below, or create your own payment link.</p>
        </div>
        <div className="two-col">
          <FaucetCard />
          <article className="card muted-card">
            <h3>What you'll see</h3>
            <ul className="checks">
              <li>A checkout that proves the invoice came from the merchant, unchanged.</li>
              <li>One signature and one transaction to pay, with no open-ended approval left behind.</li>
              <li>The store's server confirming your payment on-chain and delivering the order.</li>
              <li>The merchant's dashboard: balance, payments, withdrawals and refunds.</li>
            </ul>
          </article>
        </div>
      </section>

      <section className="section" id="store">
        <div className="section-head">
          <p className="eyebrow">Step 2 · As a customer</p>
          <h2>Buy from the demo store</h2>
          <p className="muted">
            Prices come from the store's server, which signs each invoice. After you pay, its server checks the gateway
            and sends your licence key.{" "}
            <a href={`#/dashboard/${DEMO_MERCHANT}`}>See the store's dashboard</a>.
          </p>
        </div>
        <Store />
      </section>

      <section className="section" id="merchants">
        <div className="section-head">
          <p className="eyebrow">Step 3 · As a merchant</p>
          <h2>Accept payments in a minute</h2>
        </div>
        <div className="merchant-cta">
          <ol className="cta-steps">
            <li>Register your store with one transaction.</li>
            <li>Create a payment link: your wallet signs it, nothing is sent.</li>
            <li>Pay it from another wallet, then withdraw or refund from your dashboard.</li>
          </ol>
          <a className="btn btn-primary" href="#/dashboard">
            Open your dashboard
          </a>
        </div>
      </section>

      <section className="section" id="how">
        <div className="section-head">
          <p className="eyebrow">Enforced by the contract</p>
          <h2>How it's built</h2>
        </div>
        <div className="feature-grid">
          <Feature title="Free, tamper-proof invoices">
            Invoices are EIP-712 signatures over merchant, token, amount, order and expiry. Change one byte and the
            gateway rejects it.
          </Feature>
          <Feature title="Paid once, never twice">
            Each merchant's order id can be paid a single time. Merchants can void an unpaid link on-chain.
          </Feature>
          <Feature title="One-transaction checkout">
            EIP-2612 permits replace the approve step, for this exact amount only. A front-run permit can't block the
            payment.
          </Feature>
          <Feature title="Only the merchant moves funds">
            Balances can go to the merchant's payout address or back to a customer as a refund. The admin can't touch
            them.
          </Feature>
          <Feature title="Exact amounts only">
            Tokens are allowlisted, and the gateway checks the amount it actually received, so fee-on-transfer tokens
            can't short a merchant.
          </Feature>
          <Feature title="Smart-wallet merchants">
            Signatures are checked with ERC-1271 too, so a Safe or any smart account can sign a store's invoices.
          </Feature>
        </div>

        <div className="integrate">
          <div>
            <h3>Verify payments from your backend</h3>
            <p className="muted">
              Don't trust the browser. Before shipping, your server asks the gateway directly. This is all the demo
              store's order function does.
            </p>
          </div>
          <pre className="code">
            <code>{`const paid = await client.readContract({
  address: CANAL_GATEWAY,
  abi: gatewayAbi,
  functionName: "isPaid",
  args: [STORE_ADDRESS, orderId],
});
if (paid) fulfilOrder(orderId);`}</code>
          </pre>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Verified contracts</h2>
          <p className="muted">Built on audited OpenZeppelin 5 modules. Tests run in CI on every commit.</p>
        </div>
        <ul className="contract-list">
          <ContractRow name="CanalGateway" note="Invoices, payments, balances, refunds" address={ADDRESSES.gateway} />
          <ContractRow name="CanalUSD" note="Demo stablecoin (6 decimals, permit)" address={ADDRESSES.usd} />
          <ContractRow name="CanalFaucet" note="Test cUSD and gas for visitors" address={ADDRESSES.faucet} />
        </ul>
      </section>
    </main>
  );
}

function Feature({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="feature">
      <h3>{title}</h3>
      <p className="muted">{children}</p>
    </article>
  );
}

function ContractRow({ name, note, address }: { name: string; note: string; address: string }) {
  return (
    <li>
      <div>
        <p className="contract-name">{name}</p>
        <p className="muted small">{note}</p>
      </div>
      <a className="mono" href={`${addressUrl(address)}#code`} target="_blank" rel="noreferrer">
        {shortAddress(address)} ↗
      </a>
    </li>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <p>Canal is a demo on Base Sepolia testnet. Test tokens only; not audited.</p>
      <a href={REPO_URL} target="_blank" rel="noreferrer">
        Source on GitHub
      </a>
    </footer>
  );
}

/** Water stepping down through three basins of a canal lock. */
function HeroArt() {
  const wave = (x: number, y: number, w: number) => {
    const seg = w / 4;
    let d = `M${x} ${y}`;
    for (let i = 0; i < 4; i++) d += ` q${seg / 2} ${i % 2 ? 7 : -7} ${seg} 0`;
    return d;
  };
  const basins = [
    { x: 0, y: 110, w: 130 },
    { x: 145, y: 190, w: 130 },
    { x: 290, y: 270, w: 130 },
  ];
  return (
    <svg className="hero-art" viewBox="0 0 420 380" aria-hidden="true">
      {basins.map((b, i) => (
        <g key={i}>
          <rect x={b.x} y={b.y} width={b.w} height={360 - b.y} fill="var(--accent)" opacity={0.08 + i * 0.07} />
          {[0, 1, 2].map((k) => (
            <path key={k} d={wave(b.x + 8, b.y + 18 + k * 26, b.w - 16)} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinecap="round" opacity={0.35 + i * 0.25} />
          ))}
        </g>
      ))}
      <path d="M137.5 60V360M282.5 140V360" stroke="var(--ink)" strokeWidth={5} strokeLinecap="round" />
      <path d="M0 360H420" stroke="var(--ink)" strokeWidth={2} />
    </svg>
  );
}
