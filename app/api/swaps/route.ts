import { NextResponse } from "next/server";
import { parseAbiItem, type Address } from "viem";
import { getPourAddresses } from "@/lib/contracts";
import { publicClient, resolvePoolForToken } from "@/lib/indexer";

export const revalidate = 0;
export const maxDuration = 60;

const DEPLOY_BLOCK = BigInt(process.env.NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK ?? "0");

const swapEvent = parseAbiItem(
  "event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)"
);

const TWO_96 = 2 ** 96;

/**
 * Price history for a token, reconstructed from the pool's on-chain Swap events.
 * Returns { unit, points: [{ time, value }] } where value is the token price in the paired
 * asset and time is unix seconds. Feeds the TradingView chart. No KV/cron needed.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token");
  if (!token) return NextResponse.json({ unit: "", points: [] });

  try {
    const resolved = await resolvePoolForToken(token as Address);
    if (!resolved) return NextResponse.json({ unit: "", points: [] });

    const client = publicClient();
    const { poolManager } = getPourAddresses();

    let logs = await client.getLogs({
      address: poolManager,
      event: swapEvent,
      args: { id: resolved.poolId },
      fromBlock: DEPLOY_BLOCK,
      toBlock: "latest",
    });
    // Bound work: keep the most recent 1000 swaps.
    if (logs.length > 1000) logs = logs.slice(logs.length - 1000);

    // Resolve block timestamps (deduped).
    const blocks = [...new Set(logs.map((l) => l.blockNumber))];
    const blockTime = new Map<bigint, number>();
    await Promise.all(
      blocks.map(async (b) => {
        if (b == null) return;
        const blk = await client.getBlock({ blockNumber: b });
        blockTime.set(b, Number(blk.timestamp));
      })
    );

    const raw = logs
      .map((l) => {
        const args = (l as unknown as { args: { sqrtPriceX96: bigint } }).args;
        const p = Number(args.sqrtPriceX96) / TWO_96;
        const c1PerC0 = p * p; // currency1 per currency0
        // token price in the paired asset:
        const value = resolved.isPairedCurrency0 ? (c1PerC0 === 0 ? 0 : 1 / c1PerC0) : c1PerC0;
        const time = l.blockNumber != null ? blockTime.get(l.blockNumber) ?? 0 : 0;
        return { time, value };
      })
      .filter((p) => p.time > 0 && Number.isFinite(p.value) && p.value > 0)
      .sort((a, b) => a.time - b.time);

    // lightweight-charts requires strictly ascending, unique times — keep last per second.
    const byTime = new Map<number, number>();
    for (const p of raw) byTime.set(p.time, p.value);
    const points = [...byTime.entries()].map(([time, value]) => ({ time, value }));

    return NextResponse.json({ unit: resolved.unit, points });
  } catch (e) {
    return NextResponse.json(
      { unit: "", points: [], error: e instanceof Error ? e.message : "failed" },
      { status: 200 }
    );
  }
}
