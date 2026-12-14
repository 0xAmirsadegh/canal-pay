import { getAddress, isAddress, isHex, keccak256, toBytes, encodeAbiParameters } from "viem";
import type { Address, Hex } from "./contracts";

/**
 * A payment link carries a signed invoice plus a human-readable memo. The memo is not free text
 * riding along: the on-chain order id is keccak256(memo + salt), so the checkout recomputes it and
 * a link whose memo was edited no longer matches the merchant's signature.
 */
export type PaymentLink = {
  merchant: Address;
  token: Address;
  amount: bigint;
  expiresAt: number;
  memo: string;
  salt: Hex;
  signature: Hex;
};

export type Invoice = {
  merchant: Address;
  token: Address;
  amount: bigint;
  orderId: Hex;
  expiresAt: bigint;
};

export const MAX_MEMO = 80;

export function orderIdOf(memo: string, salt: Hex): Hex {
  return keccak256(toBytes(`${memo}\n${salt}`));
}

export function paymentIdOf(merchant: Address, orderId: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [merchant, orderId]));
}

export function toInvoice(link: Omit<PaymentLink, "signature">): Invoice {
  return {
    merchant: link.merchant,
    token: link.token,
    amount: link.amount,
    orderId: orderIdOf(link.memo, link.salt),
    expiresAt: BigInt(link.expiresAt),
  };
}

export function randomSalt(): Hex {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(data: string): string {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function encodeLink(link: PaymentLink): string {
  return toBase64Url(
    JSON.stringify({
      v: 1,
      m: link.merchant,
      t: link.token,
      a: link.amount.toString(),
      x: link.expiresAt,
      n: link.memo,
      s: link.salt,
      g: link.signature,
    }),
  );
}

/** Returns undefined for anything that isn't a well-formed link. */
export function decodeLink(data: string): PaymentLink | undefined {
  try {
    const raw = JSON.parse(fromBase64Url(data));
    if (raw.v !== 1 || !isAddress(raw.m) || !isAddress(raw.t)) return undefined;
    if (typeof raw.a !== "string" || !/^\d{1,40}$/.test(raw.a)) return undefined;
    if (!Number.isSafeInteger(raw.x) || typeof raw.n !== "string" || raw.n.length > MAX_MEMO) return undefined;
    if (!isHex(raw.s) || !isHex(raw.g)) return undefined;
    return {
      merchant: getAddress(raw.m),
      token: getAddress(raw.t),
      amount: BigInt(raw.a),
      expiresAt: raw.x,
      memo: raw.n,
      salt: raw.s,
      signature: raw.g,
    };
  } catch {
    return undefined;
  }
}

/** Absolute URL of the checkout page for a link. */
export function checkoutUrl(encoded: string, origin = globalThis.location?.origin ?? ""): string {
  return `${origin}/#/pay/${encoded}`;
}
