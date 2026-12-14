// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title CanalFaucet
/// @notice Testnet faucet that gives visitors test cUSD to try Canal checkout.
///         - `claim()`: a user with gas claims cUSD for themselves.
///         - `claimFor()`: an approved relayer (the dApp's backend) pays the gas and sends the user
///           cUSD plus a small amount of ETH, so a brand-new wallet can pay an invoice right away.
/// @dev - The token supply is fixed (CanalUSD has no mint); the faucet only hands out tokens it
///        was funded with. Anyone can top it up by sending it cUSD.
///      - One claim per address per `cooldown`, shared by both claim paths and enforced on-chain.
///      - The ETH drip is skipped when the recipient already holds enough gas or the faucet's ETH
///        runs out, so an empty ETH balance never blocks token claims.
///      - State is updated before any transfer, and every claim path is `nonReentrant`.
contract CanalFaucet is Ownable2Step, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    /// @notice Token handed out by the faucet.
    IERC20 public immutable token;

    /// @notice Tokens sent per claim.
    uint256 public tokenAmount;
    /// @notice ETH sent per relayed claim to cover the user's first transactions.
    uint256 public ethAmount;
    /// @notice Seconds an address must wait between claims.
    uint256 public cooldown;

    mapping(address relayer => bool allowed) public isRelayer;
    mapping(address account => uint256 timestamp) public lastClaimAt;

    event Claimed(address indexed recipient, address indexed caller, uint256 tokenAmount, uint256 ethAmount);
    event RelayerUpdated(address indexed relayer, bool allowed);
    event ConfigUpdated(uint256 tokenAmount, uint256 ethAmount, uint256 cooldown);
    event Funded(address indexed from, uint256 amount);
    event TokensWithdrawn(address indexed to, uint256 amount);
    event EthWithdrawn(address indexed to, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error NotRelayer(address caller);
    error CooldownActive(uint256 availableAt);
    error EmptyFaucet();
    error EthTransferFailed();

    constructor(IERC20 token_, uint256 tokenAmount_, uint256 ethAmount_, uint256 cooldown_, address initialOwner)
        Ownable(initialOwner)
    {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
        _setConfig(tokenAmount_, ethAmount_, cooldown_);
    }

    /// @notice Accept ETH to fund gas drips.
    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    // ----------------------------------------------------------------------
    // Claims
    // ----------------------------------------------------------------------

    /// @notice Claim test tokens for yourself (you pay the gas, no ETH drip).
    function claim() external nonReentrant whenNotPaused {
        _claim(msg.sender, false);
    }

    /// @notice Relayer-only: send test tokens and a gas drip to `recipient`, paying the gas for them.
    function claimFor(address recipient) external nonReentrant whenNotPaused {
        if (!isRelayer[msg.sender]) revert NotRelayer(msg.sender);
        _claim(recipient, true);
    }

    /// @notice Timestamp from which `account` may claim again (0 = now).
    function nextClaimAt(address account) public view returns (uint256) {
        uint256 last = lastClaimAt[account];
        return last == 0 ? 0 : last + cooldown;
    }

    /// @notice Whether `account` can claim right now.
    function canClaim(address account) external view returns (bool) {
        return block.timestamp >= nextClaimAt(account) && token.balanceOf(address(this)) >= tokenAmount;
    }

    // ----------------------------------------------------------------------
    // Owner actions
    // ----------------------------------------------------------------------

    function setRelayer(address relayer, bool allowed) external onlyOwner {
        if (relayer == address(0)) revert ZeroAddress();
        isRelayer[relayer] = allowed;
        emit RelayerUpdated(relayer, allowed);
    }

    function setConfig(uint256 tokenAmount_, uint256 ethAmount_, uint256 cooldown_) external onlyOwner {
        _setConfig(tokenAmount_, ethAmount_, cooldown_);
    }

    function withdrawTokens(uint256 amount) external onlyOwner {
        token.safeTransfer(owner(), amount);
        emit TokensWithdrawn(owner(), amount);
    }

    function withdrawEth(uint256 amount) external onlyOwner nonReentrant {
        (bool ok,) = owner().call{value: amount}("");
        if (!ok) revert EthTransferFailed();
        emit EthWithdrawn(owner(), amount);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ----------------------------------------------------------------------
    // Internal
    // ----------------------------------------------------------------------

    function _claim(address recipient, bool withGas) internal {
        if (recipient == address(0)) revert ZeroAddress();

        uint256 availableAt = nextClaimAt(recipient);
        if (block.timestamp < availableAt) revert CooldownActive(availableAt);

        uint256 amount = tokenAmount;
        if (token.balanceOf(address(this)) < amount) revert EmptyFaucet();

        uint256 drip = ethAmount;
        if (!withGas || drip == 0 || recipient.balance >= drip || address(this).balance < drip) drip = 0;

        lastClaimAt[recipient] = block.timestamp;

        token.safeTransfer(recipient, amount);
        if (drip > 0) {
            (bool ok,) = recipient.call{value: drip}("");
            if (!ok) revert EthTransferFailed();
        }

        emit Claimed(recipient, msg.sender, amount, drip);
    }

    function _setConfig(uint256 tokenAmount_, uint256 ethAmount_, uint256 cooldown_) internal {
        if (tokenAmount_ == 0) revert ZeroAmount();
        tokenAmount = tokenAmount_;
        ethAmount = ethAmount_;
        cooldown = cooldown_;
        emit ConfigUpdated(tokenAmount_, ethAmount_, cooldown_);
    }
}
