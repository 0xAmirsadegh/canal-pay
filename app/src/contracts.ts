import { parseAbi } from "viem";

export const CHAIN_ID = 84532; // Base Sepolia
export const EXPLORER = "https://sepolia.basescan.org";
export const REPO_URL = "https://github.com/0xAmirsadegh/canal-pay";

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

export const ZERO: Address = "0x0000000000000000000000000000000000000000";

/** Base Sepolia deployment (see the README's Deployments table). */
export const ADDRESSES: Record<"usd" | "gateway" | "faucet", Address> = {
  usd: "0x190F1B0200b7aC3a288E5bA24F021F7F71640e5D",
  gateway: "0x66F2850C26AA199FE166210bD39De80D1E2461C0",
  faucet: "0x03120f69aa720Ae74d5d2243BeBAa0cC2D0f5d3D",
};

/** The deployer runs the demo store; its invoices are signed by the backend (see netlify/functions). */
export const DEMO_MERCHANT: Address = "0x038927c2c42A905F71Ad78244dEe42c1af345f72";

export const DEPLOYED = ADDRESSES.gateway !== ZERO;

export type TokenInfo = {
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  /** Where to get test funds: our own faucet, or the issuer's public faucet. */
  faucetUrl?: string;
};

/** Tokens the gateway accepts on Base Sepolia. Circle's test USDC and EURC support EIP-2612 permits. */
export const TOKENS: TokenInfo[] = [
  { address: ADDRESSES.usd, symbol: "cUSD", name: "Canal USD (demo)", decimals: 6 },
  {
    address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    symbol: "USDC",
    name: "USD Coin (Circle testnet)",
    decimals: 6,
    faucetUrl: "https://faucet.circle.com/",
  },
  {
    address: "0x808456652fdb597867f38412077A9182bf77359F",
    symbol: "EURC",
    name: "Euro Coin (Circle testnet)",
    decimals: 6,
    faucetUrl: "https://faucet.circle.com/",
  },
];

export function tokenInfo(address: string | undefined): TokenInfo | undefined {
  if (!address) return undefined;
  return TOKENS.find((t) => t.address.toLowerCase() === address.toLowerCase());
}

export const gatewayAbi = parseAbi([
  "struct Invoice { address merchant; address token; uint256 amount; bytes32 orderId; uint64 expiresAt; }",
  "struct Merchant { string name; address payout; address signer; uint64 registeredAt; }",
  "struct Payment { uint8 status; uint64 paidAt; address merchant; address payer; address token; bytes32 orderId; uint256 amount; uint256 fee; uint256 refunded; }",
  "function registerMerchant(string name, address payout, address signer)",
  "function updateMerchant(string name, address payout, address signer)",
  "function pay(Invoice inv, bytes signature) returns (bytes32)",
  "function payWithPermit(Invoice inv, bytes signature, uint256 permitDeadline, uint8 v, bytes32 r, bytes32 s) returns (bytes32)",
  "function cancelInvoice(bytes32 orderId)",
  "function refund(bytes32 orderId, uint256 amount)",
  "function withdraw(address token, uint256 amount)",
  "function checkInvoice(Invoice inv, bytes signature) view returns (bool ok, string reason)",
  "function merchantOf(address merchant) view returns (Merchant)",
  "function paymentOf(bytes32 paymentId) view returns (Payment)",
  "function paymentCountOf(address merchant) view returns (uint256)",
  "function paymentsOf(address merchant, uint256 offset, uint256 limit) view returns (Payment[])",
  "function merchantBalance(address merchant, address token) view returns (uint256)",
  "function isPaid(address merchant, bytes32 orderId) view returns (bool)",
  "function feeBps() view returns (uint16)",
  "function totalPayments() view returns (uint256)",
  "function volume(address token) view returns (uint256)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function nonces(address owner) view returns (uint256)",
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
]);

export const faucetAbi = parseAbi([
  "function tokenAmount() view returns (uint256)",
  "function ethAmount() view returns (uint256)",
  "function nextClaimAt(address account) view returns (uint256)",
  "function claimFor(address recipient)",
]);

export const gateway = { address: ADDRESSES.gateway, abi: gatewayAbi } as const;
export const faucet = { address: ADDRESSES.faucet, abi: faucetAbi } as const;

/** CanalGateway.Status, in order. */
export const STATUS = ["None", "Paid", "Cancelled"] as const;

/** EIP-712 domain and type of a Canal invoice (must match CanalGateway). */
export const INVOICE_DOMAIN = { name: "Canal", version: "1", chainId: CHAIN_ID, verifyingContract: ADDRESSES.gateway } as const;
export const INVOICE_TYPES = {
  Invoice: [
    { name: "merchant", type: "address" },
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "orderId", type: "bytes32" },
    { name: "expiresAt", type: "uint64" },
  ],
} as const;

export const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;
