// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title CanalGateway
/// @notice Stablecoin payment gateway. Merchants sign invoices off-chain (EIP-712, no gas);
///         customers pay them on-chain in one transaction, optionally with an EIP-2612 permit
///         instead of a separate approval. Proceeds are credited to the merchant's balance, which
///         only the merchant can withdraw (to its payout address) or refund to the original payer.
/// @dev Design notes:
///      - Each (merchant, orderId) pair can be paid once, so a signed invoice can't be replayed.
///        A merchant can void an unpaid invoice with `cancelInvoice`.
///      - Signatures are checked with SignatureChecker, so the signer may be an EOA or an ERC-1271
///        smart-contract wallet (a multisig, for example).
///      - Only allowlisted tokens are accepted, and the exact invoiced amount must arrive (fee-on-
///        transfer and rebasing tokens are rejected).
///      - The owner sets the token allowlist and the protocol fee (capped at 1%). The owner can
///        pause new payments, but can never move merchant balances: withdrawals and refunds keep
///        working while paused.
///      - Checks-effects-interactions everywhere, plus `nonReentrant` on every token transfer.
contract CanalGateway is EIP712, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ----------------------------------------------------------------------
    // Types
    // ----------------------------------------------------------------------

    /// @notice What a merchant signs. `expiresAt` is a unix timestamp.
    struct Invoice {
        address merchant;
        address token;
        uint256 amount;
        bytes32 orderId;
        uint64 expiresAt;
    }

    struct Merchant {
        string name;
        address payout;
        address signer;
        uint64 registeredAt;
    }

    enum Status {
        None,
        Paid,
        Cancelled
    }

    struct Payment {
        Status status;
        uint64 paidAt;
        address merchant;
        address payer;
        address token;
        bytes32 orderId;
        uint256 amount;
        uint256 fee;
        uint256 refunded;
    }

    // ----------------------------------------------------------------------
    // Constants and state
    // ----------------------------------------------------------------------

    bytes32 public constant INVOICE_TYPEHASH =
        keccak256("Invoice(address merchant,address token,uint256 amount,bytes32 orderId,uint64 expiresAt)");

    /// @notice Hard cap on the protocol fee: 100 basis points = 1%.
    uint16 public constant MAX_FEE_BPS = 100;
    uint256 private constant BPS = 10_000;
    uint256 private constant MAX_NAME_LENGTH = 32;

    uint16 public feeBps;
    address public feeRecipient;

    mapping(address token => bool allowed) public isTokenAllowed;
    mapping(address merchant => Merchant) private _merchants;
    mapping(bytes32 paymentId => Payment) private _payments;
    mapping(address merchant => bytes32[] paymentIds) private _merchantPayments;

    /// @notice Merchant funds held by the gateway, withdrawable by the merchant.
    mapping(address merchant => mapping(address token => uint256 amount)) public merchantBalance;
    /// @notice Protocol fees collected, sent to `feeRecipient` by `collectFees`.
    mapping(address token => uint256 amount) public feesAccrued;

    /// @notice Lifetime gross volume per token and number of paid invoices (for dashboards).
    mapping(address token => uint256 amount) public volume;
    uint256 public totalPayments;

    // ----------------------------------------------------------------------
    // Events and errors
    // ----------------------------------------------------------------------

    event MerchantRegistered(address indexed merchant, string name, address payout, address signer);
    event MerchantUpdated(address indexed merchant, string name, address payout, address signer);
    event InvoicePaid(
        bytes32 indexed paymentId,
        address indexed merchant,
        address indexed payer,
        bytes32 orderId,
        address token,
        uint256 amount,
        uint256 fee
    );
    event InvoiceCancelled(bytes32 indexed paymentId, address indexed merchant, bytes32 orderId);
    event Refunded(bytes32 indexed paymentId, address indexed merchant, address indexed payer, uint256 amount);
    event Withdrawn(address indexed merchant, address indexed token, address to, uint256 amount);
    event FeesCollected(address indexed token, address indexed to, uint256 amount);
    event TokenAllowed(address indexed token, bool allowed);
    event FeeUpdated(uint16 feeBps, address feeRecipient);

    error ZeroAddress();
    error ZeroAmount();
    error InvalidName();
    error AlreadyRegistered();
    error NotRegistered(address merchant);
    error TokenNotAllowed(address token);
    error InvoiceExpired(uint64 expiresAt);
    error InvoiceNotPayable(Status status);
    error InvalidSignature();
    error AmountMismatch(uint256 expected, uint256 received);
    error FeeTooHigh(uint16 feeBps);
    error NotPaid();
    error RefundTooLarge(uint256 refundable);
    error InsufficientBalance(uint256 available);

    // ----------------------------------------------------------------------
    // Setup
    // ----------------------------------------------------------------------

    constructor(address initialOwner, uint16 feeBps_, address feeRecipient_)
        EIP712("Canal", "1")
        Ownable(initialOwner)
    {
        _setFee(feeBps_, feeRecipient_);
    }

    // ----------------------------------------------------------------------
    // Merchants
    // ----------------------------------------------------------------------

    /// @notice Become a merchant. `payout` receives withdrawals; `signer` signs invoices.
    function registerMerchant(string calldata name, address payout, address signer) external {
        if (_merchants[msg.sender].registeredAt != 0) revert AlreadyRegistered();
        _validate(name, payout, signer);
        _merchants[msg.sender] = Merchant(name, payout, signer, uint64(block.timestamp));
        emit MerchantRegistered(msg.sender, name, payout, signer);
    }

    /// @notice Change name, payout address or invoice signer. Invoices signed by the old signer
    ///         stop being payable immediately.
    function updateMerchant(string calldata name, address payout, address signer) external {
        Merchant storage m = _merchants[msg.sender];
        if (m.registeredAt == 0) revert NotRegistered(msg.sender);
        _validate(name, payout, signer);
        m.name = name;
        m.payout = payout;
        m.signer = signer;
        emit MerchantUpdated(msg.sender, name, payout, signer);
    }

    // ----------------------------------------------------------------------
    // Payments
    // ----------------------------------------------------------------------

    /// @notice Pay a signed invoice. The caller must have approved the gateway for `inv.amount`.
    function pay(Invoice calldata inv, bytes calldata signature)
        external
        nonReentrant
        whenNotPaused
        returns (bytes32 paymentId)
    {
        return _pay(inv, signature);
    }

    /// @notice Pay a signed invoice with an EIP-2612 permit: one transaction, no separate approval.
    /// @dev The permit is wrapped in try/catch, so a front-run permit (already used) can't block
    ///      the payment; transferFrom still checks the allowance.
    function payWithPermit(
        Invoice calldata inv,
        bytes calldata signature,
        uint256 permitDeadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant whenNotPaused returns (bytes32 paymentId) {
        try IERC20Permit(inv.token).permit(msg.sender, address(this), inv.amount, permitDeadline, v, r, s) {} catch {}
        return _pay(inv, signature);
    }

    /// @notice Void an unpaid invoice so it can never be paid.
    function cancelInvoice(bytes32 orderId) external {
        bytes32 id = paymentIdOf(msg.sender, orderId);
        Payment storage p = _payments[id];
        if (p.status != Status.None) revert InvoiceNotPayable(p.status);
        p.status = Status.Cancelled;
        p.merchant = msg.sender;
        p.orderId = orderId;
        emit InvoiceCancelled(id, msg.sender, orderId);
    }

    /// @notice Refund part or all of a payment to its payer, from the merchant's balance.
    function refund(bytes32 orderId, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        bytes32 id = paymentIdOf(msg.sender, orderId);
        Payment storage p = _payments[id];
        if (p.status != Status.Paid) revert NotPaid();

        uint256 refundable = p.amount - p.refunded;
        if (amount > refundable) revert RefundTooLarge(refundable);
        uint256 available = merchantBalance[msg.sender][p.token];
        if (amount > available) revert InsufficientBalance(available);

        p.refunded += amount;
        merchantBalance[msg.sender][p.token] = available - amount;
        IERC20(p.token).safeTransfer(p.payer, amount);
        emit Refunded(id, msg.sender, p.payer, amount);
    }

    /// @notice Send `amount` of the merchant's balance to its payout address.
    function withdraw(address token, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Merchant storage m = _merchants[msg.sender];
        if (m.registeredAt == 0) revert NotRegistered(msg.sender);
        uint256 available = merchantBalance[msg.sender][token];
        if (amount > available) revert InsufficientBalance(available);

        merchantBalance[msg.sender][token] = available - amount;
        IERC20(token).safeTransfer(m.payout, amount);
        emit Withdrawn(msg.sender, token, m.payout, amount);
    }

    /// @notice Send accrued protocol fees to the fee recipient. Anyone may call it.
    function collectFees(address token) external nonReentrant {
        uint256 amount = feesAccrued[token];
        if (amount == 0) revert ZeroAmount();
        feesAccrued[token] = 0;
        IERC20(token).safeTransfer(feeRecipient, amount);
        emit FeesCollected(token, feeRecipient, amount);
    }

    // ----------------------------------------------------------------------
    // Views
    // ----------------------------------------------------------------------

    /// @notice EIP-712 digest a merchant's signer must sign for `inv`.
    function hashInvoice(Invoice calldata inv) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(INVOICE_TYPEHASH, inv.merchant, inv.token, inv.amount, inv.orderId, inv.expiresAt))
        );
    }

    /// @notice Unique id of a merchant's order: one payment per id.
    function paymentIdOf(address merchant, bytes32 orderId) public pure returns (bytes32) {
        return keccak256(abi.encode(merchant, orderId));
    }

    /// @notice Server-side check a merchant's backend can call before shipping an order.
    function isPaid(address merchant, bytes32 orderId) external view returns (bool) {
        return _payments[paymentIdOf(merchant, orderId)].status == Status.Paid;
    }

    /// @notice Whether `inv` can be paid right now with `signature`, and why not if it can't.
    /// @return ok True if a payment would go through (allowance and balance aside).
    /// @return reason Empty when ok; otherwise a short reason for the UI.
    function checkInvoice(Invoice calldata inv, bytes calldata signature)
        external
        view
        returns (bool ok, string memory reason)
    {
        if (paused()) return (false, "Payments are paused");
        if (_merchants[inv.merchant].registeredAt == 0) return (false, "Unknown merchant");
        if (!isTokenAllowed[inv.token]) return (false, "Token not accepted");
        if (inv.amount == 0) return (false, "Zero amount");
        if (block.timestamp > inv.expiresAt) return (false, "Invoice expired");
        Status status = _payments[paymentIdOf(inv.merchant, inv.orderId)].status;
        if (status == Status.Paid) return (false, "Already paid");
        if (status == Status.Cancelled) return (false, "Cancelled by the merchant");
        if (!SignatureChecker.isValidSignatureNow(_merchants[inv.merchant].signer, hashInvoice(inv), signature)) {
            return (false, "Invalid signature");
        }
        return (true, "");
    }

    /// @notice Fee and merchant proceeds for a payment of `amount` at the current fee.
    function quote(uint256 amount) public view returns (uint256 fee, uint256 net) {
        fee = (amount * feeBps) / BPS;
        net = amount - fee;
    }

    function merchantOf(address merchant) external view returns (Merchant memory) {
        return _merchants[merchant];
    }

    function paymentOf(bytes32 paymentId) external view returns (Payment memory) {
        return _payments[paymentId];
    }

    function paymentCountOf(address merchant) external view returns (uint256) {
        return _merchantPayments[merchant].length;
    }

    /// @notice A merchant's payments, newest first, paginated. No indexer needed.
    function paymentsOf(address merchant, uint256 offset, uint256 limit) external view returns (Payment[] memory page) {
        bytes32[] storage ids = _merchantPayments[merchant];
        uint256 total = ids.length;
        if (offset >= total) return new Payment[](0);
        uint256 count = total - offset < limit ? total - offset : limit;
        page = new Payment[](count);
        for (uint256 i; i < count; ++i) {
            page[i] = _payments[ids[total - 1 - offset - i]];
        }
    }

    // ----------------------------------------------------------------------
    // Owner
    // ----------------------------------------------------------------------

    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        isTokenAllowed[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    /// @notice Change the fee for future payments. Capped at MAX_FEE_BPS.
    function setFee(uint16 feeBps_, address feeRecipient_) external onlyOwner {
        _setFee(feeBps_, feeRecipient_);
    }

    /// @notice Stop new payments. Withdrawals, refunds and fee collection keep working.
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ----------------------------------------------------------------------
    // Internal
    // ----------------------------------------------------------------------

    function _pay(Invoice calldata inv, bytes calldata signature) internal returns (bytes32 id) {
        address signer = _merchants[inv.merchant].signer;
        if (signer == address(0)) revert NotRegistered(inv.merchant);
        if (!isTokenAllowed[inv.token]) revert TokenNotAllowed(inv.token);
        if (inv.amount == 0) revert ZeroAmount();
        if (block.timestamp > inv.expiresAt) revert InvoiceExpired(inv.expiresAt);

        id = paymentIdOf(inv.merchant, inv.orderId);
        Payment storage p = _payments[id];
        if (p.status != Status.None) revert InvoiceNotPayable(p.status);
        if (!SignatureChecker.isValidSignatureNow(signer, hashInvoice(inv), signature)) revert InvalidSignature();

        uint256 fee = _record(p, id, inv);
        _pull(inv.token, inv.amount);

        emit InvoicePaid(id, inv.merchant, msg.sender, inv.orderId, inv.token, inv.amount, fee);
    }

    /// @dev Effects of a payment, written before any token moves.
    function _record(Payment storage p, bytes32 id, Invoice calldata inv) internal returns (uint256 fee) {
        uint256 net;
        (fee, net) = quote(inv.amount);
        p.status = Status.Paid;
        p.paidAt = uint64(block.timestamp);
        p.merchant = inv.merchant;
        p.payer = msg.sender;
        p.token = inv.token;
        p.orderId = inv.orderId;
        p.amount = inv.amount;
        p.fee = fee;
        _merchantPayments[inv.merchant].push(id);
        merchantBalance[inv.merchant][inv.token] += net;
        feesAccrued[inv.token] += fee;
        volume[inv.token] += inv.amount;
        totalPayments += 1;
    }

    /// @dev Pulls exactly `amount` from the payer; rejects tokens that deliver less (fee-on-transfer).
    function _pull(address token, uint256 amount) internal {
        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = IERC20(token).balanceOf(address(this)) - before;
        if (received != amount) revert AmountMismatch(amount, received);
    }

    function _validate(string calldata name, address payout, address signer) internal pure {
        uint256 length = bytes(name).length;
        if (length == 0 || length > MAX_NAME_LENGTH) revert InvalidName();
        if (payout == address(0) || signer == address(0)) revert ZeroAddress();
    }

    function _setFee(uint16 feeBps_, address feeRecipient_) internal {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh(feeBps_);
        if (feeRecipient_ == address(0)) revert ZeroAddress();
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        emit FeeUpdated(feeBps_, feeRecipient_);
    }
}
