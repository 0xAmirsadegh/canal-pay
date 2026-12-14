// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CanalUSD} from "../src/CanalUSD.sol";

contract CanalUSDTest is Test {
    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    CanalUSD internal usd;
    address internal holder;
    uint256 internal holderKey;
    address internal spender = makeAddr("spender");

    uint256 internal constant SUPPLY = 1_000_000_000e6;

    function setUp() public {
        (holder, holderKey) = makeAddrAndKey("holder");
        usd = new CanalUSD(holder, SUPPLY);
    }

    function test_Metadata() public view {
        assertEq(usd.name(), "Canal USD");
        assertEq(usd.symbol(), "cUSD");
        assertEq(usd.decimals(), 6);
        assertEq(usd.totalSupply(), SUPPLY);
        assertEq(usd.balanceOf(holder), SUPPLY);
    }

    function test_RevertWhen_RecipientIsZero() public {
        vm.expectRevert(CanalUSD.ZeroAddress.selector);
        new CanalUSD(address(0), SUPPLY);
    }

    function test_PermitSetsAllowance() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(abi.encode(PERMIT_TYPEHASH, holder, spender, 25e6, usd.nonces(holder), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usd.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(holderKey, digest);

        usd.permit(holder, spender, 25e6, deadline, v, r, s);

        assertEq(usd.allowance(holder, spender), 25e6);
        assertEq(usd.nonces(holder), 1);
    }

    function testFuzz_SupplyIsMintedOnce(uint256 supply) public {
        supply = bound(supply, 1, type(uint128).max);
        CanalUSD token = new CanalUSD(holder, supply);
        assertEq(token.totalSupply(), supply);
    }
}
