import { useState } from "react";
import { PRODUCTS, STORE_NAME } from "../store";
import { fmt } from "../format";

/**
 * The demo store. "Buy" asks the store's backend (/api/invoice) for a signed invoice and opens
 * the checkout. The price is set by the server and covered by its signature, so it can't be
 * changed in the browser.
 */
export function Store() {
  const [loading, setLoading] = useState<string>();
  const [error, setError] = useState<string>();

  async function buy(id: string) {
    setLoading(id);
    setError(undefined);
    try {
      const res = await fetch("/api/invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product: id }),
      });
      const body = (await res.json()) as { link?: string; error?: string };
      if (!res.ok || !body.link) throw new Error(body.error ?? "The store could not create an invoice.");
      window.location.hash = `#/pay/${body.link}`;
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(undefined);
    }
  }

  return (
    <div className="store">
      <div className="store-bar">
        <span className="store-logo" aria-hidden="true">
          D
        </span>
        <div>
          <p className="store-name">{STORE_NAME}</p>
          <p className="muted small">A sample merchant. Its server signs every invoice.</p>
        </div>
      </div>
      <ul className="products">
        {PRODUCTS.map((p) => (
          <li key={p.id} className="product">
            <div className={`product-art art-${p.id}`} aria-hidden="true" />
            <div className="product-body">
              <p className="product-name">{p.name}</p>
              <p className="muted small">{p.blurb}</p>
            </div>
            <div className="product-foot">
              <p className="price">
                {fmt(p.price, 6, 0)} <span>cUSD</span>
              </p>
              <button className="btn btn-primary btn-sm" onClick={() => buy(p.id)} disabled={!!loading}>
                {loading === p.id ? "Creating invoice…" : "Buy"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="tx tx-error">{error}</p>}
    </div>
  );
}
