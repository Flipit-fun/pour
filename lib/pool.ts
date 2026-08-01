import {
  keccak256,
  encodeAbiParameters,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

// Must match PourConstants in the contracts.
export const LP_FEE = 0;
export const TICK_SPACING = 60;
export const Q192 = 1n << 192n;
export const MASK_160 = (1n << 160n) - 1n;
export const POOLS_SLOT = 6n; // PoolManager._pools storage slot (v4-core StateLibrary)

/** The non-launched-token side of a pool. ETH is represented by the zero address. */
export type Paired = { address: Address; symbol: string; decimals: number };

export const ethPaired: Paired = { address: zeroAddress, symbol: "ETH", decimals: 18 };

export type PoolInfo = {
  isPairedCurrency0: boolean;
  currency0: Address;
  currency1: Address;
  key: {
    currency0: Address;
    currency1: Address;
    fee: number;
    tickSpacing: number;
    hooks: Address;
  };
  poolId: Hex;
};

/** Builds the v4 PoolKey + poolId for a Pour pool pairing `token` with `paired`. */
export function buildPool(token: Address, paired: Address, hook: Address): PoolInfo {
  const isPairedCurrency0 = paired.toLowerCase() < token.toLowerCase();
  const currency0 = isPairedCurrency0 ? paired : token;
  const currency1 = isPairedCurrency0 ? token : paired;
  const key = { currency0, currency1, fee: LP_FEE, tickSpacing: TICK_SPACING, hooks: hook };
  const poolId = keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [currency0, currency1, LP_FEE, TICK_SPACING, hook]
    )
  );
  return { isPairedCurrency0, currency0, currency1, key, poolId };
}

/** Storage slot for a pool's state (slot0) in the PoolManager. */
export function poolStateSlot(poolId: Hex): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, POOLS_SLOT])
  );
}

/**
 * Fully-diluted value of `token` (18 decimals) denominated in the paired asset (18 decimals),
 * in wei, from the pool's current sqrtPriceX96. Assumes both sides use 18 decimals.
 */
export function fdvInPairedWei(
  totalSupply: bigint,
  sqrtPriceX96: bigint,
  isPairedCurrency0: boolean
): bigint {
  if (sqrtPriceX96 <= 0n) return 0n;
  const sq = sqrtPriceX96 * sqrtPriceX96;
  // paired-per-token: token is currency1 when paired is currency0.
  return isPairedCurrency0 ? (totalSupply * Q192) / sq : (totalSupply * sq) / Q192;
}
