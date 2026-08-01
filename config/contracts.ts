import type { Address } from "viem";
import { robinhoodChainMainnet, robinhoodChainTestnet } from "./chains";

/**
 * On-chain contract addresses, keyed by chainId.
 *
 * Uniswap v4 core/periphery are deployed on Robinhood Chain (v2/v3/v4 + UniversalRouter
 * shipped day one). PoolManager is the canonical singleton address across supported chains.
 *
 * TODO(confirm): PositionManager / UniversalRouter / Quoter / StateView / Permit2 addresses
 * per chain from the official Robinhood Chain v4 deployments page before wiring swaps/liquidity:
 * https://developers.uniswap.org/docs/protocols/v3/deployments/v3-robinhood-chain-deployments
 *
 * pour.launchFactory / pour.hookImplementation are deployed by
 * packages/contracts/script/DeployPour.s.sol — paste the printed addresses below
 * after running it against the target chain.
 */

type UniswapV4Addresses = {
  poolManager: Address;
  positionManager?: Address;
  universalRouter?: Address;
  quoter?: Address;
  stateView?: Address;
  permit2?: Address;
};

type PourAddresses = {
  launchFactory?: Address;
  hookImplementation?: Address;
  swapRouter?: Address;
};

export type ChainContracts = {
  uniswapV4: UniswapV4Addresses;
  pour: PourAddresses;
};

// Uniswap v4 PoolManager on Robinhood mainnet (verified on-chain, chainId 4663).
// NOTE: this is NOT the Ethereum canonical singleton — v4 addresses differ per chain.
const POOL_MANAGER_MAINNET: Address = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
// Permit2 is at its canonical address on Robinhood mainnet (verified).
const PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

// IMPORTANT: Uniswap v4 is NOT deployed on Robinhood TESTNET (46630). There is no
// PoolManager there, so launches/pools only work on mainnet. The testnet entry exists
// for wallet/chain wiring only.
const POOL_MANAGER_TESTNET_PLACEHOLDER: Address = "0x0000000000000000000000000000000000000000";

export const contractsByChain: Record<number, ChainContracts> = {
  [robinhoodChainMainnet.id]: {
    uniswapV4: {
      poolManager: POOL_MANAGER_MAINNET,
      permit2: PERMIT2,
      // Uniswap v4 Quoter, verified bound to the mainnet PoolManager. Used for exact swap quotes.
      quoter: "0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94",
      // positionManager: "0x...",   // TODO(confirm) — not required by the app today
      // universalRouter: "0x...",   // TODO(confirm) — we use our own PourSwapRouter
      // stateView: "0x...",         // TODO(confirm) — app reads slot0 via extsload instead
    },
    pour: {
      launchFactory: "0x4D8227dbcCf6D413aE41aaE7291e1Fb1b25Cd7DE",
      hookImplementation: "0x73F97eF19327A72f39F1677aA1470881e875EA88",
      swapRouter: "0xba6E661222cA757e52F0e609fFA7923AE174D694",
    },
  },
  [robinhoodChainTestnet.id]: {
    uniswapV4: {
      // v4 core is not deployed on testnet — see note above.
      poolManager: POOL_MANAGER_TESTNET_PLACEHOLDER,
    },
    pour: {},
  },
};

export function getContracts(chainId: number): ChainContracts {
  const c = contractsByChain[chainId];
  if (!c) {
    throw new Error(`No contract config registered for chainId ${chainId}`);
  }
  return c;
}

/**
 * Launchpad pool convention — every Pour pool uses the same fee tier + tick spacing
 * so the frontend can derive pool IDs without a round trip. Values are placeholders
 * until the hook design in Phase 2 fixes them.
 */
export const POOL_CONVENTION = {
  // Dynamic fee flag (0x800000) is typical for hook-managed fees in v4; using a
  // static 1% tier here as a placeholder until the hook fee model is finalized.
  fee: 10_000,
  tickSpacing: 200,
} as const;
