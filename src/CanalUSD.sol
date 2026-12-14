// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title CanalUSD (cUSD)
/// @notice Test stablecoin for the Canal demo. It mirrors USDC's shape (6 decimals, EIP-2612
///         permit) so the gateway is exercised exactly as it would be with a real stablecoin.
/// @dev Fixed supply minted once at deployment; there is no mint function and no owner.
///      Testnet only: it has no value and no peg.
contract CanalUSD is ERC20, ERC20Permit {
    error ZeroAddress();

    constructor(address recipient, uint256 supply) ERC20("Canal USD", "cUSD") ERC20Permit("Canal USD") {
        if (recipient == address(0)) revert ZeroAddress();
        _mint(recipient, supply);
    }

    /// @notice Same as USDC.
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
