// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";

import {PourLaunchFactory} from "../src/PourLaunchFactory.sol";
import {PourHook} from "../src/PourHook.sol";

/// @notice Deploys the Pour factory + hook.
///
/// Steps performed:
///   1. Deploy PourLaunchFactory (owner = broadcasting account).
///   2. Mine a CREATE2 salt so the hook address encodes the required permission bits.
///   3. Deploy PourHook via the canonical CREATE2 deployer (Foundry routes `new{salt}`
///      through 0x4e59...956C when broadcasting).
///   4. Wire the hook into the factory (setHook, one-time).
///
/// Env vars:
///   PRIVATE_KEY        deployer key (must be funded on the target chain)
///   POOL_MANAGER       Uniswap v4 PoolManager on the target chain
///                      (canonical: 0x000000000004444c5dc75cB358380D2e3dE08A90)
///   PROTOCOL_TREASURY  (optional) protocol fee recipient; defaults to the deployer
///
/// Run (Robinhood testnet):
///   forge script script/DeployPour.s.sol:DeployPour \
///     --rpc-url https://rpc.testnet.chain.robinhood.com/ --broadcast -vvvv
contract DeployPour is Script {
    /// @dev Deterministic CREATE2 deployer proxy used by Foundry for `new{salt}` in scripts.
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    uint160 internal constant HOOK_FLAGS = uint160(
        Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG
            | Hooks.BEFORE_SWAP_FLAG | Hooks.BEFORE_SWAP_RETURNS_DELTA_FLAG
    );

    function run() external returns (PourLaunchFactory factory, PourHook hook) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        IPoolManager poolManager = IPoolManager(vm.envAddress("POOL_MANAGER"));
        address treasury = vm.envOr("PROTOCOL_TREASURY", deployer);

        vm.startBroadcast(pk);

        factory = new PourLaunchFactory(poolManager);

        (address hookAddr, bytes32 salt) = HookMiner.find(
            CREATE2_DEPLOYER, HOOK_FLAGS, type(PourHook).creationCode, abi.encode(poolManager, address(factory), treasury)
        );
        hook = new PourHook{salt: salt}(poolManager, address(factory), treasury);
        require(address(hook) == hookAddr, "hook address mismatch");

        factory.setHook(hook);

        vm.stopBroadcast();

        console2.log("PoolManager:      ", address(poolManager));
        console2.log("PourLaunchFactory:", address(factory));
        console2.log("PourHook:         ", address(hook));
        console2.log("ProtocolTreasury: ", treasury);
    }
}
