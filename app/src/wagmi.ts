import { createConfig } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";
import { rpcTransport } from "./rpc";

// Browser wallets (MetaMask, Rabby, Coinbase Wallet extension, ...) are discovered
// automatically through EIP-6963; `injected()` is a fallback for older wallets.
// All reads go through our own fallback list of public RPCs, not the wallet's RPC.
export const config = createConfig({
  chains: [baseSepolia],
  connectors: [injected()],
  transports: {
    [baseSepolia.id]: rpcTransport(),
  },
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
