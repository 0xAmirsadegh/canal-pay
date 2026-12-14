// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {CanalUSD} from "../src/CanalUSD.sol";
import {CanalFaucet} from "../src/CanalFaucet.sol";

/// Recipient that tries to claim again while receiving the gas drip.
contract ReentrantRecipient {
    CanalFaucet internal immutable faucet;

    constructor(CanalFaucet faucet_) {
        faucet = faucet_;
    }

    receive() external payable {
        faucet.claim();
    }
}

contract CanalFaucetTest is Test {
    CanalUSD internal token;
    CanalFaucet internal faucet;

    address internal owner = makeAddr("owner");
    address internal relayer = makeAddr("relayer");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    uint256 internal constant TOKENS_PER_CLAIM = 1_000 ether;
    uint256 internal constant GAS_DRIP = 0.0002 ether;
    uint256 internal constant COOLDOWN = 1 days;
    uint256 internal constant FAUCET_TOKENS = 1_000_000 ether;
    uint256 internal constant FAUCET_ETH = 1 ether;

    function setUp() public {
        vm.warp(1_700_000_000);
        token = new CanalUSD(owner, 1_000_000_000 ether);
        faucet = new CanalFaucet(token, TOKENS_PER_CLAIM, GAS_DRIP, COOLDOWN, owner);

        vm.startPrank(owner);
        token.transfer(address(faucet), FAUCET_TOKENS);
        faucet.setRelayer(relayer, true);
        vm.stopPrank();

        vm.deal(address(faucet), FAUCET_ETH);
    }

    // ------------------------------------------------------------------
    // Self-claim
    // ------------------------------------------------------------------

    function test_ClaimSendsTokensWithoutGasDrip() public {
        vm.prank(alice);
        faucet.claim();

        assertEq(token.balanceOf(alice), TOKENS_PER_CLAIM);
        assertEq(alice.balance, 0);
        assertEq(faucet.lastClaimAt(alice), block.timestamp);
    }

    function test_RevertWhen_ClaimingDuringCooldown() public {
        vm.prank(alice);
        faucet.claim();

        vm.warp(block.timestamp + COOLDOWN - 1);
        uint256 availableAt = faucet.nextClaimAt(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CanalFaucet.CooldownActive.selector, availableAt));
        faucet.claim();
    }

    function test_CanClaimAgainAfterCooldown() public {
        vm.prank(alice);
        faucet.claim();

        vm.warp(block.timestamp + COOLDOWN);
        vm.prank(alice);
        faucet.claim();

        assertEq(token.balanceOf(alice), TOKENS_PER_CLAIM * 2);
    }

    function test_CanClaimReflectsCooldown() public {
        assertTrue(faucet.canClaim(alice));
        vm.prank(alice);
        faucet.claim();
        assertFalse(faucet.canClaim(alice));
        vm.warp(block.timestamp + COOLDOWN);
        assertTrue(faucet.canClaim(alice));
    }

    // ------------------------------------------------------------------
    // Relayed claim (gasless onboarding)
    // ------------------------------------------------------------------

    function test_RelayerClaimSendsTokensAndGas() public {
        vm.prank(relayer);
        faucet.claimFor(alice);

        assertEq(token.balanceOf(alice), TOKENS_PER_CLAIM);
        assertEq(alice.balance, GAS_DRIP);
        assertEq(address(faucet).balance, FAUCET_ETH - GAS_DRIP);
    }

    function test_NoGasDripWhenRecipientAlreadyHasGas() public {
        vm.deal(alice, 1 ether);
        vm.prank(relayer);
        faucet.claimFor(alice);

        assertEq(token.balanceOf(alice), TOKENS_PER_CLAIM);
        assertEq(alice.balance, 1 ether);
        assertEq(address(faucet).balance, FAUCET_ETH);
    }

    function test_TokensStillSentWhenFaucetOutOfEth() public {
        vm.deal(address(faucet), 0);
        vm.prank(relayer);
        faucet.claimFor(alice);

        assertEq(token.balanceOf(alice), TOKENS_PER_CLAIM);
        assertEq(alice.balance, 0);
    }

    function test_RevertWhen_NonRelayerCallsClaimFor() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CanalFaucet.NotRelayer.selector, bob));
        faucet.claimFor(alice);
    }

    function test_SelfAndRelayedClaimsShareCooldown() public {
        vm.prank(alice);
        faucet.claim();

        uint256 availableAt = faucet.nextClaimAt(alice);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(CanalFaucet.CooldownActive.selector, availableAt));
        faucet.claimFor(alice);
    }

    function test_RevertWhen_RecipientIsZero() public {
        vm.prank(relayer);
        vm.expectRevert(CanalFaucet.ZeroAddress.selector);
        faucet.claimFor(address(0));
    }

    function test_ReentrancyIsBlocked() public {
        ReentrantRecipient attacker = new ReentrantRecipient(faucet);

        // The re-entrant claim reverts, so the gas drip fails and the whole claim is rolled back.
        vm.prank(relayer);
        vm.expectRevert(CanalFaucet.EthTransferFailed.selector);
        faucet.claimFor(address(attacker));

        assertEq(token.balanceOf(address(attacker)), 0);
        assertEq(address(faucet).balance, FAUCET_ETH);
    }

    function test_RevertWhen_FaucetEmpty() public {
        vm.prank(owner);
        faucet.withdrawTokens(FAUCET_TOKENS);

        vm.prank(alice);
        vm.expectRevert(CanalFaucet.EmptyFaucet.selector);
        faucet.claim();
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    function test_OwnerCanUpdateConfig() public {
        vm.prank(owner);
        faucet.setConfig(500 ether, 0.0001 ether, 12 hours);

        assertEq(faucet.tokenAmount(), 500 ether);
        assertEq(faucet.ethAmount(), 0.0001 ether);
        assertEq(faucet.cooldown(), 12 hours);
    }

    function test_RevertWhen_ConfigTokenAmountIsZero() public {
        vm.prank(owner);
        vm.expectRevert(CanalFaucet.ZeroAmount.selector);
        faucet.setConfig(0, GAS_DRIP, COOLDOWN);
    }

    function test_RevertWhen_NonOwnerUpdatesConfig() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        faucet.setConfig(1 ether, 0, 0);
    }

    function test_OwnerCanRemoveRelayer() public {
        vm.prank(owner);
        faucet.setRelayer(relayer, false);

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(CanalFaucet.NotRelayer.selector, relayer));
        faucet.claimFor(alice);
    }

    function test_PauseBlocksClaims() public {
        vm.prank(owner);
        faucet.pause();

        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        faucet.claim();

        vm.prank(relayer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        faucet.claimFor(alice);
    }

    function test_OwnerWithdrawsEth() public {
        vm.prank(owner);
        faucet.withdrawEth(0.4 ether);

        assertEq(owner.balance, 0.4 ether);
        assertEq(address(faucet).balance, FAUCET_ETH - 0.4 ether);
    }

    function test_AcceptsEthFunding() public {
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        (bool ok,) = address(faucet).call{value: 0.5 ether}("");

        assertTrue(ok);
        assertEq(address(faucet).balance, FAUCET_ETH + 0.5 ether);
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    function testFuzz_CooldownAlwaysEnforced(uint256 wait) public {
        wait = bound(wait, 0, COOLDOWN * 3);

        vm.prank(relayer);
        faucet.claimFor(alice);
        vm.warp(block.timestamp + wait);

        if (wait < COOLDOWN) {
            uint256 availableAt = faucet.nextClaimAt(alice); // read before vm.prank, which only covers the next call
            vm.prank(relayer);
            vm.expectRevert(abi.encodeWithSelector(CanalFaucet.CooldownActive.selector, availableAt));
            faucet.claimFor(alice);
        } else {
            vm.prank(relayer);
            faucet.claimFor(alice);
            assertEq(token.balanceOf(alice), TOKENS_PER_CLAIM * 2);
        }
    }

    /// Many different users: every one gets exactly one claim and at most one drip.
    function testFuzz_ManyUsersEachGetOneDrip(uint8 users) public {
        uint256 n = bound(users, 1, 50);
        for (uint256 i = 0; i < n; i++) {
            address user = address(uint160(0x10000 + i));
            vm.prank(relayer);
            faucet.claimFor(user);
            assertEq(token.balanceOf(user), TOKENS_PER_CLAIM);
            assertEq(user.balance, GAS_DRIP);
        }
        assertEq(address(faucet).balance, FAUCET_ETH - GAS_DRIP * n);
    }
}
