import { fallback, http } from "viem";

/**
 * Public Base Sepolia endpoints, tried in order. Free public RPCs throttle or time out now and
 * then; with a fallback list one slow provider never takes the whole app down.
 */
export const RPC_URLS = [
  "https://sepolia.base.org",
  "https://base-sepolia-rpc.publicnode.com",
  "https://base-sepolia.gateway.tenderly.co",
];

export const rpcTransport = () => fallback(RPC_URLS.map((url) => http(url, { timeout: 10_000, retryCount: 1 })));
