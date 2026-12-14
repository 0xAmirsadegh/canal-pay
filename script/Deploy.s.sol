// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CanalUSD} from "../src/CanalUSD.sol";
import {CanalGateway} from "../src/CanalGateway.sol";
import {CanalFaucet} from "../src/CanalFaucet.sol";

/// @notice Deploys Canal for the live demo.
/// @dev Required env: RELAYER_ADDRESS. Optional env: FAUCET_ETH [0.1 ether].
///
///      - The gateway accepts the demo token cUSD and, on Base Sepolia, Circle's test USDC and EURC.
///      - The deployer registers the "Canal Demo Store" merchant. Its invoices are signed by the
///        relayer key, which lives only in the dApp's backend (a Netlify Function), the same way a
///        real store's server would sign invoices. Proceeds go to the deployer.
///      - The protocol fee is 0.5% (the contract caps it at 1%) and accrues to the deployer.
contract Deploy is Script {
    uint256 internal constant SUPPLY = 1_000_000_000e6; // 1B cUSD
    uint256 internal constant FAUCET_TOKENS = 100_000_000e6;
    uint256 internal constant FAUCET_PER_CLAIM = 100e6;
    uint256 internal constant FAUCET_GAS_DRIP = 0.0002 ether;
    uint16 internal constant FEE_BPS = 50;

    uint256 internal constant BASE_SEPOLIA = 84532;
    address internal constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    address internal constant BASE_SEPOLIA_EURC = 0x808456652fdb597867f38412077A9182bf77359F;

    CanalUSD public usd;
    CanalGateway public gateway;
    CanalFaucet public faucet;

    function run() external {
        address deployer = msg.sender;
        address relayer = vm.envAddress("RELAYER_ADDRESS");
        uint256 faucetEth = vm.envOr("FAUCET_ETH", uint256(0.1 ether));

        vm.startBroadcast();

        usd = new CanalUSD(deployer, SUPPLY);
        gateway = new CanalGateway(deployer, FEE_BPS, deployer);
        gateway.setTokenAllowed(address(usd), true);
        if (block.chainid == BASE_SEPOLIA) {
            gateway.setTokenAllowed(BASE_SEPOLIA_USDC, true);
            gateway.setTokenAllowed(BASE_SEPOLIA_EURC, true);
        }

        faucet = new CanalFaucet(usd, FAUCET_PER_CLAIM, FAUCET_GAS_DRIP, 1 days, deployer);
        faucet.setRelayer(relayer, true);
        usd.transfer(address(faucet), FAUCET_TOKENS);
        (bool funded,) = address(faucet).call{value: faucetEth}("");
        require(funded, "faucet funding failed");

        gateway.registerMerchant("Canal Demo Store", deployer, relayer);

        vm.stopBroadcast();

        console2.log("CanalUSD     :", address(usd));
        console2.log("CanalGateway :", address(gateway));
        console2.log("CanalFaucet  :", address(faucet));
    }
}
