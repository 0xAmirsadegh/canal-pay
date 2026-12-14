// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {CanalUSD} from "../src/CanalUSD.sol";
import {CanalGateway} from "../src/CanalGateway.sol";

/// Minimal ERC-1271 smart wallet: valid when its owner key signed the hash.
contract SmartWallet is IERC1271 {
    address public immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function isValidSignature(bytes32 hash, bytes memory signature) external view returns (bytes4) {
        return ECDSA.recover(hash, signature) == owner ? IERC1271.isValidSignature.selector : bytes4(0xffffffff);
    }
}

/// Token that burns 1% of every transfer, so the receiver gets less than was sent.
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {
        _mint(msg.sender, 1_000_000e18);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 burnt = value / 100;
            super._update(from, address(0), burnt);
            super._update(from, to, value - burnt);
        } else {
            super._update(from, to, value);
        }
    }
}

contract CanalGatewayTest is Test {
    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    CanalUSD internal usd;
    CanalGateway internal gateway;

    address internal owner = makeAddr("owner");
    address internal treasury = makeAddr("treasury");
    address internal merchant = makeAddr("merchant");
    address internal payout = makeAddr("payout");
    address internal bob = makeAddr("bob");
    address internal signer;
    uint256 internal signerKey;
    address internal alice;
    uint256 internal aliceKey;

    uint16 internal constant FEE_BPS = 50; // 0.5%
    uint256 internal constant PRICE = 25e6; // 25 cUSD
    bytes32 internal constant ORDER = keccak256("order-1");

    function setUp() public {
        vm.warp(1_700_000_000);
        (signer, signerKey) = makeAddrAndKey("signer");
        (alice, aliceKey) = makeAddrAndKey("alice");

        usd = new CanalUSD(address(this), 1_000_000e6);
        usd.transfer(alice, 1_000e6);
        usd.transfer(bob, 1_000e6);

        gateway = new CanalGateway(owner, FEE_BPS, treasury);
        vm.prank(owner);
        gateway.setTokenAllowed(address(usd), true);

        vm.prank(merchant);
        gateway.registerMerchant("Demo Store", payout, signer);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _invoice(uint256 amount, bytes32 orderId) internal view returns (CanalGateway.Invoice memory) {
        return CanalGateway.Invoice({
            merchant: merchant,
            token: address(usd),
            amount: amount,
            orderId: orderId,
            expiresAt: uint64(block.timestamp + 1 hours)
        });
    }

    function _sign(CanalGateway.Invoice memory inv, uint256 key) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, gateway.hashInvoice(inv));
        return abi.encodePacked(r, s, v);
    }

    function _payAs(address payer, CanalGateway.Invoice memory inv) internal returns (bytes32 id) {
        bytes memory sig = _sign(inv, signerKey);
        vm.startPrank(payer);
        usd.approve(address(gateway), inv.amount);
        id = gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function _permitSig(uint256 key, address holder, uint256 value, uint256 deadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash =
            keccak256(abi.encode(PERMIT_TYPEHASH, holder, address(gateway), value, usd.nonces(holder), deadline));
        return vm.sign(key, keccak256(abi.encodePacked("\x19\x01", usd.DOMAIN_SEPARATOR(), structHash)));
    }

    // ------------------------------------------------------------------
    // Merchants
    // ------------------------------------------------------------------

    function test_RegisterMerchant() public view {
        CanalGateway.Merchant memory m = gateway.merchantOf(merchant);
        assertEq(m.name, "Demo Store");
        assertEq(m.payout, payout);
        assertEq(m.signer, signer);
        assertEq(m.registeredAt, block.timestamp);
    }

    function test_RevertWhen_RegisteringTwice() public {
        vm.prank(merchant);
        vm.expectRevert(CanalGateway.AlreadyRegistered.selector);
        gateway.registerMerchant("Again", payout, signer);
    }

    function test_RevertWhen_NameIsEmptyOrTooLong() public {
        vm.startPrank(bob);
        vm.expectRevert(CanalGateway.InvalidName.selector);
        gateway.registerMerchant("", bob, bob);
        vm.expectRevert(CanalGateway.InvalidName.selector);
        gateway.registerMerchant("A name that is far too long for a store", bob, bob);
        vm.stopPrank();
    }

    function test_RevertWhen_PayoutOrSignerIsZero() public {
        vm.startPrank(bob);
        vm.expectRevert(CanalGateway.ZeroAddress.selector);
        gateway.registerMerchant("Bob", address(0), bob);
        vm.expectRevert(CanalGateway.ZeroAddress.selector);
        gateway.registerMerchant("Bob", bob, address(0));
        vm.stopPrank();
    }

    function test_UpdateMerchantInvalidatesOldSigner() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory oldSig = _sign(inv, signerKey);

        (address newSigner, uint256 newKey) = makeAddrAndKey("new-signer");
        vm.prank(merchant);
        gateway.updateMerchant("Demo Store 2", payout, newSigner);
        assertEq(gateway.merchantOf(merchant).name, "Demo Store 2");

        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(CanalGateway.InvalidSignature.selector);
        gateway.pay(inv, oldSig);
        gateway.pay(inv, _sign(inv, newKey));
        vm.stopPrank();
        assertTrue(gateway.isPaid(merchant, ORDER));
    }

    function test_RevertWhen_UpdatingUnregisteredMerchant() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.NotRegistered.selector, bob));
        gateway.updateMerchant("Bob", bob, bob);
    }

    // ------------------------------------------------------------------
    // Paying
    // ------------------------------------------------------------------

    function test_PayWithApproval() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes32 expectedId = gateway.paymentIdOf(merchant, ORDER);
        (uint256 fee, uint256 net) = gateway.quote(PRICE);
        assertEq(fee, 125_000); // 0.5% of 25 cUSD
        assertEq(net, PRICE - fee);

        bytes memory sig = _sign(inv, signerKey);
        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectEmit(true, true, true, true, address(gateway));
        emit CanalGateway.InvoicePaid(expectedId, merchant, alice, ORDER, address(usd), PRICE, fee);
        bytes32 id = gateway.pay(inv, sig);
        vm.stopPrank();

        assertEq(id, expectedId);
        assertEq(usd.balanceOf(alice), 1_000e6 - PRICE);
        assertEq(usd.balanceOf(address(gateway)), PRICE);
        assertEq(gateway.merchantBalance(merchant, address(usd)), net);
        assertEq(gateway.feesAccrued(address(usd)), fee);
        assertEq(gateway.volume(address(usd)), PRICE);
        assertEq(gateway.totalPayments(), 1);
        assertTrue(gateway.isPaid(merchant, ORDER));

        CanalGateway.Payment memory p = gateway.paymentOf(id);
        assertEq(uint8(p.status), uint8(CanalGateway.Status.Paid));
        assertEq(p.payer, alice);
        assertEq(p.merchant, merchant);
        assertEq(p.token, address(usd));
        assertEq(p.orderId, ORDER);
        assertEq(p.amount, PRICE);
        assertEq(p.fee, fee);
        assertEq(p.paidAt, block.timestamp);
    }

    function test_PayWithPermitInOneTransaction() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);
        uint256 deadline = block.timestamp + 10 minutes;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(aliceKey, alice, PRICE, deadline);

        assertEq(usd.allowance(alice, address(gateway)), 0);
        vm.prank(alice);
        gateway.payWithPermit(inv, sig, deadline, v, r, s);

        assertTrue(gateway.isPaid(merchant, ORDER));
        assertEq(usd.balanceOf(alice), 1_000e6 - PRICE);
        assertEq(usd.allowance(alice, address(gateway)), 0);
    }

    function test_FrontRunPermitCannotBlockPayment() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);
        uint256 deadline = block.timestamp + 10 minutes;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(aliceKey, alice, PRICE, deadline);

        // An observer copies the permit from the mempool and submits it first.
        vm.prank(bob);
        usd.permit(alice, address(gateway), PRICE, deadline, v, r, s);

        vm.prank(alice);
        gateway.payWithPermit(inv, sig, deadline, v, r, s);
        assertTrue(gateway.isPaid(merchant, ORDER));
    }

    function test_RevertWhen_PayingTwice() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        _payAs(alice, inv);

        bytes memory sig = _sign(inv, signerKey);
        vm.startPrank(bob);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.InvoiceNotPayable.selector, CanalGateway.Status.Paid));
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_InvoiceExpiryIsInclusive() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);

        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.warp(inv.expiresAt + 1);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.InvoiceExpired.selector, inv.expiresAt));
        gateway.pay(inv, sig);

        vm.warp(inv.expiresAt);
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_AmountIsTampered() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);
        inv.amount = 1e6; // customer tries to pay 1 cUSD instead of 25

        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(CanalGateway.InvalidSignature.selector);
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_SignedByAnotherKey() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, aliceKey);

        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(CanalGateway.InvalidSignature.selector);
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_InvoiceIsReusedForAnotherMerchant() public {
        vm.prank(bob);
        gateway.registerMerchant("Bob's Shop", bob, signer); // same signer key, different merchant

        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);
        inv.merchant = bob;

        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(CanalGateway.InvalidSignature.selector);
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_SignatureIsFromAnotherGateway() public {
        CanalGateway other = new CanalGateway(owner, FEE_BPS, treasury);
        vm.prank(owner);
        other.setTokenAllowed(address(usd), true);
        vm.prank(merchant);
        other.registerMerchant("Demo Store", payout, signer);

        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey); // signed for `gateway`'s domain

        vm.startPrank(alice);
        usd.approve(address(other), PRICE);
        vm.expectRevert(CanalGateway.InvalidSignature.selector);
        other.pay(inv, sig);
        vm.stopPrank();
    }

    function test_SameOrderIdForDifferentMerchantsAreSeparate() public {
        (address bobSigner, uint256 bobKey) = makeAddrAndKey("bob-signer");
        vm.prank(bob);
        gateway.registerMerchant("Bob's Shop", bob, bobSigner);

        _payAs(alice, _invoice(PRICE, ORDER));

        CanalGateway.Invoice memory bobInv = _invoice(PRICE, ORDER);
        bobInv.merchant = bob;
        bytes memory sig = _sign(bobInv, bobKey);
        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        gateway.pay(bobInv, sig);
        vm.stopPrank();

        assertTrue(gateway.isPaid(merchant, ORDER));
        assertTrue(gateway.isPaid(bob, ORDER));
    }

    function test_RevertWhen_TokenNotAllowed() public {
        CanalUSD other = new CanalUSD(alice, 1_000e6);
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        inv.token = address(other);
        bytes memory sig = _sign(inv, signerKey);

        vm.startPrank(alice);
        other.approve(address(gateway), PRICE);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.TokenNotAllowed.selector, address(other)));
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_MerchantIsUnknown() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        inv.merchant = bob;
        bytes memory sig = _sign(inv, signerKey);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.NotRegistered.selector, bob));
        gateway.pay(inv, sig);
    }

    function test_RevertWhen_AmountIsZero() public {
        CanalGateway.Invoice memory inv = _invoice(0, ORDER);
        bytes memory sig = _sign(inv, signerKey);

        vm.prank(alice);
        vm.expectRevert(CanalGateway.ZeroAmount.selector);
        gateway.pay(inv, sig);
    }

    function test_RevertWhen_TokenTakesAFeeOnTransfer() public {
        FeeOnTransferToken fot = new FeeOnTransferToken();
        fot.transfer(alice, 1_000e18);
        vm.prank(owner);
        gateway.setTokenAllowed(address(fot), true);

        CanalGateway.Invoice memory inv = _invoice(100e18, ORDER);
        inv.token = address(fot);
        bytes memory sig = _sign(inv, signerKey);

        vm.startPrank(alice);
        fot.approve(address(gateway), 100e18);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.AmountMismatch.selector, 100e18, 99e18));
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_SmartContractWalletCanSignInvoices() public {
        (address walletOwner, uint256 walletKey) = makeAddrAndKey("wallet-owner");
        SmartWallet wallet = new SmartWallet(walletOwner);
        vm.prank(merchant);
        gateway.updateMerchant("Demo Store", payout, address(wallet));

        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, walletKey);

        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        gateway.pay(inv, sig);
        vm.stopPrank();
        assertTrue(gateway.isPaid(merchant, ORDER));
    }

    // ------------------------------------------------------------------
    // Cancel
    // ------------------------------------------------------------------

    function test_CancelledInvoiceCannotBePaid() public {
        vm.prank(merchant);
        gateway.cancelInvoice(ORDER);

        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);
        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.InvoiceNotPayable.selector, CanalGateway.Status.Cancelled));
        gateway.pay(inv, sig);
        vm.stopPrank();
    }

    function test_RevertWhen_CancellingAPaidInvoice() public {
        _payAs(alice, _invoice(PRICE, ORDER));

        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.InvoiceNotPayable.selector, CanalGateway.Status.Paid));
        gateway.cancelInvoice(ORDER);
    }

    function test_OthersCannotCancelAMerchantsInvoice() public {
        vm.prank(bob);
        gateway.cancelInvoice(ORDER); // only voids bob's own order id

        _payAs(alice, _invoice(PRICE, ORDER));
        assertTrue(gateway.isPaid(merchant, ORDER));
    }

    // ------------------------------------------------------------------
    // Refunds and withdrawals
    // ------------------------------------------------------------------

    function test_FullRefundReturnsEverythingToThePayer() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        (uint256 fee,) = gateway.quote(PRICE);

        // The merchant tops up its balance by the fee so it can refund in full.
        _payAs(bob, _invoice(PRICE, keccak256("order-2")));
        assertGe(gateway.merchantBalance(merchant, address(usd)), PRICE);

        vm.prank(merchant);
        gateway.refund(ORDER, PRICE);

        assertEq(usd.balanceOf(alice), 1_000e6);
        assertEq(gateway.paymentOf(gateway.paymentIdOf(merchant, ORDER)).refunded, PRICE);
        assertEq(gateway.merchantBalance(merchant, address(usd)), 2 * (PRICE - fee) - PRICE);
    }

    function test_PartialRefundsUpToTheAmountPaid() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        _payAs(bob, _invoice(PRICE, keccak256("order-2")));

        vm.startPrank(merchant);
        gateway.refund(ORDER, 10e6);
        gateway.refund(ORDER, 15e6);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.RefundTooLarge.selector, 0));
        gateway.refund(ORDER, 1);
        vm.stopPrank();

        assertEq(usd.balanceOf(alice), 1_000e6);
    }

    function test_RevertWhen_RefundingWithoutBalance() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        uint256 net = gateway.merchantBalance(merchant, address(usd));

        vm.startPrank(merchant);
        gateway.withdraw(address(usd), net);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.InsufficientBalance.selector, 0));
        gateway.refund(ORDER, 1e6);
        vm.stopPrank();
    }

    function test_RevertWhen_RefundingAnUnpaidOrder() public {
        vm.prank(merchant);
        vm.expectRevert(CanalGateway.NotPaid.selector);
        gateway.refund(ORDER, 1e6);
    }

    function test_OnlyTheMerchantCanRefund() public {
        _payAs(alice, _invoice(PRICE, ORDER));

        vm.prank(bob); // looks up bob's own order id, which was never paid
        vm.expectRevert(CanalGateway.NotPaid.selector);
        gateway.refund(ORDER, 1e6);
    }

    function test_WithdrawGoesToThePayoutAddress() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        uint256 net = gateway.merchantBalance(merchant, address(usd));

        vm.prank(merchant);
        gateway.withdraw(address(usd), net);

        assertEq(usd.balanceOf(payout), net);
        assertEq(usd.balanceOf(merchant), 0);
        assertEq(gateway.merchantBalance(merchant, address(usd)), 0);
    }

    function test_RevertWhen_WithdrawingTooMuch() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        uint256 net = gateway.merchantBalance(merchant, address(usd));

        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.InsufficientBalance.selector, net));
        gateway.withdraw(address(usd), net + 1);
    }

    function test_RevertWhen_NonMerchantWithdraws() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.NotRegistered.selector, bob));
        gateway.withdraw(address(usd), 1);
    }

    // ------------------------------------------------------------------
    // Fees and admin
    // ------------------------------------------------------------------

    function test_AnyoneCanCollectFeesToTheFeeRecipient() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        (uint256 fee,) = gateway.quote(PRICE);

        vm.prank(bob);
        gateway.collectFees(address(usd));
        assertEq(usd.balanceOf(treasury), fee);

        vm.expectRevert(CanalGateway.ZeroAmount.selector);
        gateway.collectFees(address(usd));
    }

    function test_FeeChangeOnlyAffectsFuturePayments() public {
        _payAs(alice, _invoice(PRICE, ORDER));

        vm.prank(owner);
        gateway.setFee(100, treasury);
        bytes32 id2 = _payAs(alice, _invoice(PRICE, keccak256("order-2")));

        assertEq(gateway.paymentOf(gateway.paymentIdOf(merchant, ORDER)).fee, 125_000);
        assertEq(gateway.paymentOf(id2).fee, 250_000);
    }

    function test_RevertWhen_FeeAboveOnePercent() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CanalGateway.FeeTooHigh.selector, uint16(101)));
        gateway.setFee(101, treasury);

        vm.expectRevert(abi.encodeWithSelector(CanalGateway.FeeTooHigh.selector, uint16(500)));
        new CanalGateway(owner, 500, treasury);
    }

    function test_AdminFunctionsAreOwnerOnly() public {
        vm.startPrank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        gateway.setTokenAllowed(address(usd), false);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        gateway.setFee(0, bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        gateway.pause();
        vm.stopPrank();
    }

    function test_PauseStopsPaymentsButNotWithdrawalsOrRefunds() public {
        _payAs(alice, _invoice(PRICE, ORDER));
        _payAs(bob, _invoice(PRICE, keccak256("order-2")));

        vm.prank(owner);
        gateway.pause();

        CanalGateway.Invoice memory inv = _invoice(PRICE, keccak256("order-3"));
        bytes memory sig = _sign(inv, signerKey);
        vm.startPrank(alice);
        usd.approve(address(gateway), PRICE);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        gateway.pay(inv, sig);
        vm.stopPrank();

        vm.startPrank(merchant);
        gateway.refund(ORDER, PRICE);
        gateway.withdraw(address(usd), gateway.merchantBalance(merchant, address(usd)));
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 1_000e6);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function test_PaymentsAreListedNewestFirstWithPaging() public {
        bytes32 o1 = keccak256("o1");
        bytes32 o2 = keccak256("o2");
        bytes32 o3 = keccak256("o3");
        _payAs(alice, _invoice(10e6, o1));
        _payAs(alice, _invoice(20e6, o2));
        _payAs(bob, _invoice(30e6, o3));

        assertEq(gateway.paymentCountOf(merchant), 3);

        CanalGateway.Payment[] memory page = gateway.paymentsOf(merchant, 0, 2);
        assertEq(page.length, 2);
        assertEq(page[0].orderId, o3);
        assertEq(page[0].payer, bob);
        assertEq(page[1].orderId, o2);

        page = gateway.paymentsOf(merchant, 2, 10);
        assertEq(page.length, 1);
        assertEq(page[0].orderId, o1);

        assertEq(gateway.paymentsOf(merchant, 3, 10).length, 0);
    }

    function test_CheckInvoiceExplainsWhyItCannotBePaid() public {
        CanalGateway.Invoice memory inv = _invoice(PRICE, ORDER);
        bytes memory sig = _sign(inv, signerKey);

        (bool ok, string memory reason) = gateway.checkInvoice(inv, sig);
        assertTrue(ok);
        assertEq(reason, "");

        (ok, reason) = gateway.checkInvoice(inv, _sign(inv, aliceKey));
        assertFalse(ok);
        assertEq(reason, "Invalid signature");

        vm.warp(inv.expiresAt + 1);
        (, reason) = gateway.checkInvoice(inv, sig);
        assertEq(reason, "Invoice expired");
        vm.warp(inv.expiresAt);

        _payAs(alice, inv);
        (, reason) = gateway.checkInvoice(inv, sig);
        assertEq(reason, "Already paid");

        CanalGateway.Invoice memory other = _invoice(PRICE, keccak256("void"));
        vm.prank(merchant);
        gateway.cancelInvoice(other.orderId);
        (, reason) = gateway.checkInvoice(other, _sign(other, signerKey));
        assertEq(reason, "Cancelled by the merchant");

        vm.prank(owner);
        gateway.pause();
        (, reason) = gateway.checkInvoice(other, _sign(other, signerKey));
        assertEq(reason, "Payments are paused");
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    function testFuzz_SplitAlwaysAddsUpToTheAmountPaid(uint256 amount, uint16 bps) public {
        amount = bound(amount, 1, 1_000e6);
        bps = uint16(bound(bps, 0, 100));
        vm.prank(owner);
        gateway.setFee(bps, treasury);

        _payAs(alice, _invoice(amount, ORDER));

        uint256 fee = gateway.feesAccrued(address(usd));
        assertEq(fee, (amount * bps) / 10_000);
        assertEq(gateway.merchantBalance(merchant, address(usd)) + fee, amount);
        assertEq(usd.balanceOf(address(gateway)), amount);
    }

    function testFuzz_RefundsNeverExceedThePayment(uint256 first, uint256 second) public {
        _payAs(alice, _invoice(PRICE, ORDER));
        _payAs(bob, _invoice(PRICE, keccak256("order-2")));
        first = bound(first, 1, PRICE);
        second = bound(second, 1, PRICE);

        vm.startPrank(merchant);
        gateway.refund(ORDER, first);
        if (first + second > PRICE) {
            vm.expectRevert(abi.encodeWithSelector(CanalGateway.RefundTooLarge.selector, PRICE - first));
        }
        gateway.refund(ORDER, second);
        vm.stopPrank();

        assertLe(gateway.paymentOf(gateway.paymentIdOf(merchant, ORDER)).refunded, PRICE);
    }
}
