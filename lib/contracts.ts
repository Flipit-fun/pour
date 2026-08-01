import type { Address } from "viem";
import { getContracts } from "@/config/contracts";
import { activeChain } from "@/config/chains";

/**
 * Resolves Pour's deployed addresses for the active chain. Returns undefined
 * fields until DeployPour has been run and the addresses pasted into
 * config/contracts.ts. The UI uses `isLaunchEnabled` to gate on-chain writes.
 */
export function getPourAddresses(chainId: number = activeChain.id): {
  launchFactory?: Address;
  hookImplementation?: Address;
  swapRouter?: Address;
  poolManager: Address;
} {
  const c = getContracts(chainId);
  return {
    launchFactory: c.pour.launchFactory,
    hookImplementation: c.pour.hookImplementation,
    swapRouter: c.pour.swapRouter,
    poolManager: c.uniswapV4.poolManager,
  };
}

/** Whether launches can be submitted on-chain (factory address configured). */
export function isLaunchEnabled(chainId: number = activeChain.id): boolean {
  return Boolean(getPourAddresses(chainId).launchFactory);
}
