import type { Address } from "viem";

/**
 * Canonical launch spec — the single source of truth shared by the launch form,
 * the IPFS metadata pin, and the on-chain LaunchFactory call. Mirrors the
 * fields in the launch UI:
 *
 *   Image · Name · Symbol · Description · Website · Social · Supply
 *   Swap fees (buy/sell) · Rewards (creator splits) · Initial buy custody · Initial buy
 *
 * Product invariants (shown in the form footer): fixed supply, permanently
 * locked liquidity, immutable fees — all set once at launch, in one transaction.
 */

// ---------------------------------------------------------------------------
// Fee model
// ---------------------------------------------------------------------------

/** Basis points: 1 bp = 0.01%. 100 bp = 1.00%, 10000 bp = 100%. */
export type Bps = number;

/**
 * Protocol's cut, in bps, taken OUT of the fee the creator picks (never added
 * on top). At a 1.00% (100 bp) buy fee: 0.10% protocol + 0.90% creator.
 */
export const PROTOCOL_FEE_BPS: Bps = 10; // 0.10%

/**
 * Fee bounds the contract enforces on buy/sell fees. The creator types a percent
 * (0.1%–10%) into a free-form field; 0.1% is also the protocol cut floor.
 */
export const MIN_SWAP_FEE_BPS: Bps = PROTOCOL_FEE_BPS; // 0.10% (= protocol cut floor)
export const MAX_SWAP_FEE_BPS: Bps = 1000; // 10.00% ceiling
export const MIN_SWAP_FEE_PCT = 0.1;
export const MAX_SWAP_FEE_PCT = 10;

/** Percent (e.g. "1.5") -> basis points (150). */
export function pctToBps(pct: string | number): Bps {
  const n = typeof pct === "string" ? parseFloat(pct) : pct;
  return Math.round((Number.isFinite(n) ? n : 0) * 100);
}

/** Transfer tax ceiling (0 by default in the form). */
export const MAX_TRANSFER_TAX_BPS: Bps = 500; // 5.00%

/** Split of a chosen swap fee into protocol + creator portions. */
export function splitFee(feeBps: Bps): { protocolBps: Bps; creatorBps: Bps } {
  const protocolBps = Math.min(PROTOCOL_FEE_BPS, feeBps);
  return { protocolBps, creatorBps: feeBps - protocolBps };
}

// ---------------------------------------------------------------------------
// Supply
// ---------------------------------------------------------------------------

export const TOKEN_DECIMALS = 18;
/** Default supply shown in the form ("1B"). */
export const DEFAULT_SUPPLY = 1_000_000_000n;

// ---------------------------------------------------------------------------
// Initial buy
// ---------------------------------------------------------------------------

/** Protocol minimum for the creator's seed buy (form shows "Minimum 0.0006 ETH"). */
export const MIN_INITIAL_BUY_WEI = 600_000_000_000_000n; // 0.0006 ETH

/** Custody of the tokens the creator receives from their initial buy. */
export enum CustodyMode {
  /** Immediately transferable. */
  Unlocked = 0,
  /** Held/locked by the factory for a fixed window before release. */
  Locked = 1,
}

// ---------------------------------------------------------------------------
// Rewards (creator fee splits)
// ---------------------------------------------------------------------------

/**
 * A reward recipient of the creator's fee portion. Shares are expressed in bps
 * of the creator portion and must sum to 10_000 (100%). "All to me" is a single
 * recipient at 10_000.
 */
export type RewardRecipient = {
  wallet: Address;
  /** Share of the creator fee portion, in bps (sum across recipients = 10000). */
  shareBps: Bps;
};

export const REWARD_SHARE_TOTAL_BPS: Bps = 10_000;
export const MAX_REWARD_RECIPIENTS = 8;

export function rewardsAreValid(recipients: RewardRecipient[]): boolean {
  if (recipients.length === 0 || recipients.length > MAX_REWARD_RECIPIENTS) {
    return false;
  }
  const total = recipients.reduce((sum, r) => sum + r.shareBps, 0);
  return total === REWARD_SHARE_TOTAL_BPS;
}

// ---------------------------------------------------------------------------
// Off-chain metadata (pinned to IPFS; only the resulting URI goes on-chain)
// ---------------------------------------------------------------------------

/** JSON pinned to IPFS. `metadataURI` (ipfs://...) is stored in the token. */
export type TokenMetadata = {
  name: string;
  symbol: string;
  description: string;
  /** ipfs:// URI of the uploaded image (PNG/JPEG/GIF/WebP, up to 5MB). */
  image: string;
  website?: string;
  /** Social handle, e.g. "@handle". */
  social?: string;
};

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5MB
export const IMAGE_ACCEPTED_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

// ---------------------------------------------------------------------------
// The full form state + the on-chain params derived from it
// ---------------------------------------------------------------------------

/** Everything the launch form collects, before splitting on/off-chain. */
export type LaunchFormState = {
  // metadata
  name: string;
  symbol: string;
  description: string;
  imageFile: File | null;
  website: string;
  social: string;
  // supply
  supply: bigint; // whole tokens (multiplied by 10**decimals on-chain)
  // swap fees
  buyFeeBps: Bps;
  sellFeeBps: Bps;
  transferTaxBps: Bps;
  // rewards
  rewards: RewardRecipient[];
  // initial buy
  custodyMode: CustodyMode;
  initialBuyWei: bigint;
};

/**
 * The struct passed to LaunchFactory.launchWithEth(...). `metadataURI` is filled
 * after the image + metadata JSON are pinned to IPFS.
 */
export type OnChainLaunchParams = {
  name: string;
  symbol: string;
  metadataURI: string;
  totalSupply: bigint; // already scaled by 10**decimals
  buyFeeBps: Bps;
  sellFeeBps: Bps;
  transferTaxBps: Bps;
  rewardWallets: Address[];
  rewardShareBps: Bps[];
  custodyMode: CustodyMode;
  initialBuyWei: bigint;
};
