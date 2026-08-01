import { NextResponse } from "next/server";
import { formatEther } from "viem";
import { loadLaunches } from "@/lib/indexer";
import { type Coin } from "@/lib/coins";

export const revalidate = 0;

// Light in-memory cache so the grid doesn't re-scan logs on every request.
let cache: { at: number; coins: Coin[] } | null = null;
const TTL_MS = 15_000;

function fmtAmount(wei: bigint, unit: string): string {
  if (wei <= 0n || !unit) return "—";
  const v = Number(formatEther(wei));
  if (v === 0) return "—";
  if (v < 0.0001) return `<0.0001 ${unit}`;
  if (v >= 1000) return `${Math.round(v).toLocaleString()} ${unit}`;
  return `${v.toFixed(4)} ${unit}`;
}

async function build(): Promise<Coin[]> {
  const launches = await loadLaunches();
  return launches.map((l) => ({
    address: l.token,
    name: l.symbol,
    symbol: l.symbol,
    image: "",
    method: l.method,
    marketCap: fmtAmount(l.fdvWei, l.unit),
    // 24h change is omitted (no historical store). Could be derived from Swap events later.
    change: "",
    up: true,
    pairedAsset: l.pairedAsset,
    pairedSymbol: l.pairedSymbol,
    pairedDecimals: l.pairedDecimals,
  }));
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(Number(searchParams.get("limit") ?? "50"), 100);
  const sort = searchParams.get("sort") ?? "newest";

  let coins: Coin[];
  try {
    if (cache && Date.now() - cache.at < TTL_MS) {
      coins = cache.coins;
    } else {
      coins = await build();
      cache = { at: Date.now(), coins };
    }
  } catch {
    coins = [];
  }

  const sorted = [...coins];
  if (sort === "mcap") {
    const val = (c: Coin) => parseFloat(c.marketCap) || 0;
    sorted.sort((a, b) => val(b) - val(a));
  }

  return NextResponse.json({ coins: sorted.slice(0, limit) });
}
