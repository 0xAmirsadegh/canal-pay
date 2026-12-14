import { formatUnits } from "viem";
import { EXPLORER } from "./contracts";

/** Format a token amount (6 decimals for stablecoins) for display. */
export function fmt(value: bigint | undefined, decimals = 6, maxDecimals = 2): string {
  if (value === undefined) return "—";
  const n = Number(formatUnits(value, decimals));
  return n.toLocaleString("en-US", { minimumFractionDigits: maxDecimals > 0 && n % 1 !== 0 ? 2 : 0, maximumFractionDigits: maxDecimals });
}

/** Format a wei amount as ETH for display. */
export function fmtEth(value: bigint | undefined, maxDecimals = 4): string {
  if (value === undefined) return "—";
  const n = Number(formatUnits(value, 18));
  // Small amounts keep two significant digits instead of being rounded (0.00016, not 0.0002).
  const digits = n > 0 && n < 1 ? Math.min(8, Math.max(maxDecimals, Math.ceil(-Math.log10(n)) + 2)) : maxDecimals;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function addressUrl(address: string): string {
  return `${EXPLORER}/address/${address}`;
}

export function txUrl(hash: string): string {
  return `${EXPLORER}/tx/${hash}`;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** "3d 4h", "5h 12m", "42s" */
export function duration(seconds: number): string {
  if (seconds <= 0) return "now";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${seconds}s`;
}

export function date(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function dateTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Turn wallet / RPC errors into one readable line. */
export function errorMessage(error: unknown): string {
  if (!error) return "";
  const e = error as { shortMessage?: string; message?: string };
  const msg = e.shortMessage ?? e.message ?? String(error);
  if (/user rejected|denied/i.test(msg)) return "Transaction cancelled in wallet.";
  if (/timeout|timed out|failed to fetch|http request failed|rpc request failed|rate limit|429|upgrade to paid/i.test(msg)) {
    return "The network is busy right now. Please try again in a few seconds.";
  }
  return msg.split("\n")[0];
}
