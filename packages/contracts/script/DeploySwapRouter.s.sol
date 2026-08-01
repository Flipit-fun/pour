// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PourSwapRouter} from "../src/PourSwapRouter.sol";

/// @notice Deploys the minimal PourSwapRouter.
/// Env: PRIVATE_KEY, POOL_MANAGER.
/// Run: forge script script/DeploySwapRouter.s.sol:DeploySwapRouter \
///        --rpc-url https://rpc.mainnet.chain.robinhood.com/ --broadcast -vvv
contract DeploySwapRouter is Script {
    function run() external returns (PourSwapRouter router) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        IPoolManager pm = IPoolManager(vm.envAddress("POOL_MANAGER"));
        vm.startBroadcast(pk);
        router = new PourSwapRouter(pm);
        vm.stopBroadcast();
        console2.log("PourSwapRouter:", address(router));
    }
}
