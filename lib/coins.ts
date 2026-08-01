/** Shape returned by /api/coins and rendered by the coin grid + detail page. */
export type Coin = {
  /** Token address (synthetic slug for sample data). */
  address: string;
  name: string;
  symbol: string;
  /** Resolved image URL, or "" to fall back to the initial-letter avatar. */
  image: string;
  /** Funding path label, e.g. "ETH" or "AAPL-RWA". */
  method: string;
  /** Display market cap, e.g. "$4.1M" or "—". */
  marketCap: string;
  /** Display 24h change, e.g. "+18.2%" or "new". */
  change: string;
  up: boolean;
  /** For stock-backed coins: the paired asset (undefined for ETH pools). */
  pairedAsset?: string;
  pairedSymbol?: string;
  pairedDecimals?: number;
};

export const COIN_SWATCHES = [
  "#E2A356", "#D98A78", "#C9B88A", "#DD9A4B",
  "#8FBF7A", "#C17A2E", "#B98D63", "#E0B074",
];

export function swatchFor(index: number): string {
  return COIN_SWATCHES[index % COIN_SWATCHES.length];
}
