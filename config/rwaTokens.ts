import type { Address } from "viem";
import { robinhoodChainMainnet, robinhoodChainTestnet } from "./chains";

/**
 * Tokenized stock (RWA) registry — the assets a "Fund with a stock" launch can be backed by.
 *
 * Robinhood Chain issues tokenized stocks/ETFs with Chainlink price feeds. Populate the
 * exact ERC-20 `address` and `decimals` per token from the official issuer registry before
 * enabling Phase 4 — decimals are NOT guaranteed to be 18 and are a common silent-bug source.
 *
 * TODO(confirm): real addresses + decimals per chain from the RWA issuer / block explorer.
 */

export type RwaToken = {
  /** Ticker of the underlying equity, e.g. "AAPL". */
  symbol: string;
  /** Display name, e.g. "Apple". */
  name: string;
  /** On-chain ERC-20 address. Undefined until confirmed. */
  address?: Address;
  /** ERC-20 decimals. Verify per token — do not assume 18. */
  decimals?: number;
};

export const rwaTokensByChain: Record<number, RwaToken[]> = {
  [robinhoodChainMainnet.id]: [
    {
      symbol: "AAPL",
      name: "Apple",
      address: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
      decimals: 18,
    },
  ],
  [robinhoodChainTestnet.id]: [
    {
      symbol: "AAPL",
      name: "Apple",
      // NOTE: verify this address is valid on testnet (46630); it may differ per network.
      address: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9",
      decimals: 18,
    },
  ],
};

export function getRwaTokens(chainId: number): RwaToken[] {
  return rwaTokensByChain[chainId] ?? [];
}

/** Only tokens with a confirmed address are actually launchable. */
export function getLaunchableRwaTokens(chainId: number): RwaToken[] {
  return getRwaTokens(chainId).filter((t) => Boolean(t.address));
}
