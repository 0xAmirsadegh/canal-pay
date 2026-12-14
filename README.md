# Canal

**A stablecoin payment gateway: merchants sign invoices for free, customers pay them in one transaction, and funds settle into a balance only the merchant controls, with refunds built in. Live dApp included: a demo store, a hosted checkout and a merchant dashboard.**

![CI](https://github.com/0xAmirsadegh/canal-pay/actions/workflows/test.yml/badge.svg)
![Solidity](https://img.shields.io/badge/Solidity-0.8.28-363636)
![License](https://img.shields.io/badge/license-MIT-green)

**Live demo: [canal-pay.netlify.app](https://canal-pay.netlify.app)**. Connect any browser wallet, get free test cUSD and gas, buy something from the demo store, then register your own store and send yourself a payment link.

> Demo project on Base Sepolia testnet. cUSD is a test token with no value. Not audited; do not use with real funds without an independent security review.

---

## How a payment works

```mermaid
sequenceDiagram
    participant M as Merchant (server or wallet)
    participant C as Customer
    participant G as CanalGateway
    M->>M: Sign EIP-712 invoice (merchant, token, amount, orderId, expiry). No gas.
    M-->>C: Payment link
    C->>C: Checkout verifies the signature
    C->>C: Sign EIP-2612 permit for the exact amount (free)
    C->>G: payWithPermit(invoice, signature, permit)
    G->>G: Check signature, expiry, token, not yet paid
    G->>G: Credit merchant balance (minus fee), record payment
    M->>G: isPaid(merchant, orderId)? then ship the order
    M->>G: withdraw() to payout address, or refund() to the customer
```

## Contracts

| Contract | Purpose | Key features |
|---|---|---|
| [`CanalGateway`](src/CanalGateway.sol) | Invoices, payments, balances | EIP-712 signed invoices · one payment per order id · `payWithPermit` (EIP-2612) for one-transaction checkout · ERC-1271 smart-wallet signers · merchant balances with withdraw and partial or full refunds · cancel unpaid invoices · protocol fee capped at 1% · token allowlist · pause that never locks merchant funds · on-chain payment history, paginated |
| [`CanalUSD`](src/CanalUSD.sol) | Demo stablecoin (cUSD) | 6 decimals and EIP-2612 permit, like USDC · fixed supply, no owner |
| [`CanalFaucet`](src/CanalFaucet.sol) | Onboarding for the demo | A backend relayer sends visitors 100 cUSD plus a little gas, once a day per wallet, enforced on-chain |

The gateway also accepts Circle's test **USDC** and **EURC** on Base Sepolia, so the same checkout works with real (testnet) stablecoins.

## Design decisions

- **Invoices are signatures, not transactions.** Creating an invoice costs nothing and needs no backend database; the signature binds merchant, token, amount, order id and expiry. Change one byte and the gateway rejects it.
- **Replay-proof by construction.** The payment id is `keccak256(merchant, orderId)`, and each id can be paid once. The EIP-712 domain includes chain id and gateway address, so a signature can't be reused on another deployment or chain.
- **Readable, tamper-proof links.** A link's order id is `keccak256(memo, salt)`, so the memo a customer sees ("Invoice #1042, logo design") is covered by the merchant's signature too.
- **Pull, not push.** Payments are credited to the merchant's balance. The merchant withdraws to its payout address or refunds the original payer. Nobody else can move that balance, including the contract owner.
- **Admin powers are narrow.** The owner can allowlist tokens, set the fee (max 1%) and pause new payments. Withdrawals and refunds keep working while paused. Ownership transfer is two-step.
- **Exact amounts only.** The gateway measures what it actually received, so fee-on-transfer or rebasing tokens can't short a merchant.
- **Front-running can't block checkout.** The permit call is wrapped in try/catch: if someone submits the customer's permit first, the payment still goes through on the resulting allowance.
- **No indexer needed.** Merchant payments are enumerable on-chain (`paymentsOf`), and `checkInvoice` explains why an invoice can't be paid, so the dApp reads everything straight from the contract.

## Live demo dApp

The [`app/`](app) folder holds the front-end, deployed on Netlify.

- **Stack:** React, TypeScript, Vite, wagmi and viem. Browser wallets are discovered automatically through EIP-6963.
- **Demo store:** prices live on the server. [`/api/invoice`](app/netlify/functions/invoice.ts) signs an invoice for the chosen product with the store's key, and [`/api/order`](app/netlify/functions/order.ts) checks `isPaid` on-chain before delivering a licence key. That's the integration pattern a real store would use.
- **Hosted checkout** (`/#/pay/<link>`): verifies the merchant's signature in the browser (EOA or ERC-1271), shows the invoice's status, and pays with one permit signature plus one transaction. Wallets that can't sign permits get an approve-then-pay fallback.
- **Merchant dashboard** (`/#/dashboard`): register a store, create payment links with your wallet (no gas), track and cancel them, see balances and payments, withdraw, and refund. Any merchant's dashboard can be opened read-only, for example the demo store's.
- **Gasless onboarding:** [`/api/faucet`](app/netlify/functions/faucet.ts) relays `CanalFaucet.claimFor`. The relayer key lives only in Netlify's environment variables.

### Verify a payment from your backend

```ts
const paid = await client.readContract({
  address: CANAL_GATEWAY,
  abi: gatewayAbi,
  functionName: "isPaid",
  args: [STORE_ADDRESS, orderId],
});
if (paid) fulfilOrder(orderId);
```

## Testing

```bash
forge test            # unit + fuzz tests
forge test --gas-report
```

66 tests, including:

- **Paying:** with approval and with permit, front-run permit, double payment, expiry boundary, tampered amount, wrong signer, cross-merchant and cross-deployment replay, unknown merchant, disallowed token, zero amount, fee-on-transfer token, ERC-1271 smart-wallet signer
- **Merchants:** registration rules, signer rotation invalidating old invoices, cancelling unpaid invoices, others unable to cancel or refund a merchant's orders
- **Money out:** withdrawals to the payout address, full and partial refunds, refund limits, pause blocking payments but not withdrawals or refunds, fee collection, fee changes applying only to future payments, owner-only admin
- **Views:** newest-first pagination, `checkInvoice` reasons
- **Fuzz:** fee and merchant proceeds always add up to the amount paid · refunds never exceed the payment
- **Token and faucet:** permit, fixed supply, cooldowns, relayer permissions, gas drip, re-entrancy

## Quick start

```bash
git clone https://github.com/0xAmirsadegh/canal-pay.git
cd canal-pay
forge install OpenZeppelin/openzeppelin-contracts@v5.1.0 foundry-rs/forge-std
forge build && forge test
```

## Deploy

```bash
cp .env.example .env && source .env
forge script script/Deploy.s.sol --rpc-url base_sepolia \
  --account deployer --sender <YOUR_ADDRESS> --broadcast --verify
```

## Deployments (Base Sepolia)

All contracts are verified on Basescan and Sourcify.

| Contract | Address |
|---|---|
| CanalGateway | [`0x66F2850C26AA199FE166210bD39De80D1E2461C0`](https://sepolia.basescan.org/address/0x66F2850C26AA199FE166210bD39De80D1E2461C0#code) |
| CanalUSD (cUSD) | [`0x190F1B0200b7aC3a288E5bA24F021F7F71640e5D`](https://sepolia.basescan.org/address/0x190F1B0200b7aC3a288E5bA24F021F7F71640e5D#code) |
| CanalFaucet | [`0x03120f69aa720Ae74d5d2243BeBAa0cC2D0f5d3D`](https://sepolia.basescan.org/address/0x03120f69aa720Ae74d5d2243BeBAa0cC2D0f5d3D#code) |

Accepted tokens: cUSD, Circle test [USDC](https://sepolia.basescan.org/address/0x036CbD53842c5426634e7929541eC2318f3dCF7e) and [EURC](https://sepolia.basescan.org/address/0x808456652fdb597867f38412077A9182bf77359F). Protocol fee: 0.5%. The demo store is merchant [`0x0389…5f72`](https://sepolia.basescan.org/address/0x038927c2c42A905F71Ad78244dEe42c1af345f72); its invoices are signed by the backend key [`0xd58B…0A9F`](https://sepolia.basescan.org/address/0xd58Bc8139460440C2aAAfD3635C0A071705f0A9F).

### End to end on-chain

Every flow of the gateway, run from the live dApp:

| Step | Transaction |
|---|---|
| Customer buys from the demo store (permit + pay, one transaction) | [`0x613599f9…4663`](https://sepolia.basescan.org/tx/0x613599f9bf43865d74813646908250200df08b3907c3c23730fc4d5bd09a4663) |
| A new merchant registers "Amirsadegh Studio" | [`0x54097b4f…c69f`](https://sepolia.basescan.org/tx/0x54097b4fbfd776ffcabbb87056fec29c58a69afe9a413bb0ace836b9642cc69f) |
| Customer pays the merchant's payment link (20 cUSD, Invoice #1001) | [`0xbe4282ed…3897`](https://sepolia.basescan.org/tx/0xbe4282ed8db82adc0706c75ab1c9d3de756033150de9c1ddf97327d711f43897) |
| Merchant refunds 5 cUSD of it | [`0x174ab49b…0eb4`](https://sepolia.basescan.org/tx/0x174ab49bc4d9e3b65be3d3ed9326d344a17fd9c5fa3088a2e1e53f36d6400eb4) |
| Merchant withdraws the rest (14.90 cUSD) to its payout address | [`0xd9eb0472…236d`](https://sepolia.basescan.org/tx/0xd9eb0472bd7913cbc07dd233906148a539d3b1ab5cc6c6afb36ea5cd867a236d) |
| Merchant cancels an unpaid link (Invoice #1002) | [`0xad4c2909…b7be`](https://sepolia.basescan.org/tx/0xad4c29097dba38739b0798d7520eebea16dd1338473cfdeeaf8aa8998c3db7be) |

The demo store's server then confirmed the first order with `isPaid` and issued its licence key. Balances add up: 20 paid, 0.10 fee (0.5%), 5 refunded, 14.90 withdrawn.

## Security notes

- Built on audited OpenZeppelin 5 modules (`EIP712`, `SignatureChecker`, `SafeERC20`, `Ownable2Step`, `Pausable`, `ReentrancyGuard`, `ERC20Permit`).
- A merchant's invoice-signing key can create invoices but can't move funds. Keep it on a server (as the demo store does) and rotate it with `updateMerchant` if it leaks: every invoice it signed stops being payable at once.
- Refunds come out of the merchant's current balance; a merchant that has withdrawn everything has to top up before refunding.

## License

MIT
