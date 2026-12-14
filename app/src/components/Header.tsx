import { useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "../contracts";
import { addressUrl, errorMessage, shortAddress } from "../format";

export function Header() {
  return (
    <header className="header">
      <a className="brand" href="#/" aria-label="Canal home">
        <CanalMark size={28} />
        <span className="brand-name">Canal</span>
      </a>
      <nav className="nav" aria-label="Sections">
        <a href="#try">Try it</a>
        <a href="#store">Store</a>
        <a href="#/dashboard">Dashboard</a>
        <a href="#how">How it works</a>
      </nav>
      <div className="header-right">
        <span className="network-pill">
          <span className="dot" aria-hidden="true" />
          Base Sepolia
        </span>
        <WalletButton />
      </div>
    </header>
  );
}

/** Logo: two basins of a canal lock, water stepping down past the gate. */
export function CanalMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="brand-mark" aria-hidden="true" width={size} height={size} viewBox="0 0 32 32">
      <rect x="2" y="2" width="28" height="28" rx="7" fill="#0E7C6B" />
      <rect x="6.5" y="11" width="8" height="14" rx="1.2" fill="#fff" opacity="0.45" />
      <rect x="17.5" y="17" width="8" height="8" rx="1.2" fill="#fff" />
      <path d="M16 7v18.5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function WalletButton() {
  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();
  const [open, setOpen] = useState(false);

  if (isConnected && address) {
    if (chainId !== CHAIN_ID) {
      return (
        <button className="btn btn-warn" onClick={() => switchChain({ chainId: CHAIN_ID })} disabled={switching}>
          {switching ? "Switching…" : "Switch to Base Sepolia"}
        </button>
      );
    }
    return (
      <div className="account">
        <a className="account-chip" href={addressUrl(address)} target="_blank" rel="noreferrer">
          <span className="dot" aria-hidden="true" />
          {shortAddress(address)}
        </a>
        <button className="btn btn-ghost btn-sm" onClick={() => disconnect()}>
          Disconnect
        </button>
      </div>
    );
  }

  // EIP-6963 discovers each installed wallet; hide the generic fallback when real ones exist.
  const wallets = connectors.length > 1 ? connectors.filter((c) => c.id !== "injected") : connectors;
  const hasBrowserWallet = typeof window !== "undefined" && "ethereum" in window;

  if (wallets.length === 1 && wallets[0].id === "injected" && !hasBrowserWallet) {
    return (
      <a className="btn btn-primary" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
        Install a wallet
      </a>
    );
  }

  if (wallets.length === 1) {
    return (
      <div className="wallet-wrap">
        <button className="btn btn-primary" onClick={() => connect({ connector: wallets[0] })} disabled={isPending}>
          {isPending ? "Connecting…" : "Connect wallet"}
        </button>
        {error && <p className="field-error">{errorMessage(error)}</p>}
      </div>
    );
  }

  return (
    <div className="wallet-wrap">
      <button className="btn btn-primary" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={isPending}>
        {isPending ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div className="wallet-menu" role="menu">
          {wallets.map((connector) => (
            <button
              key={connector.uid}
              className="wallet-option"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                connect({ connector });
              }}
            >
              {connector.icon && <img src={connector.icon} alt="" width={22} height={22} />}
              {connector.name}
            </button>
          ))}
        </div>
      )}
      {error && <p className="field-error">{errorMessage(error)}</p>}
    </div>
  );
}
