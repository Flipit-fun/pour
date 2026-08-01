import { NextResponse } from "next/server";
import { createPublicClient, http, formatEther, type Address, type Hex } from "viem";
import { activeChain } from "@/config/chains";
import { getPourAddresses } from "@/lib/contracts";
import { getLaunchableRwaTokens } from "@/config/rwaTokens";
import { pourLaunchFactoryAbi } from "@/lib/abis/pourLaunchFactory";
import { erc20Abi } from "@/lib/abis/erc20";
import { type Coin } from "@/lib/coins";
import { buildPool, poolStateSlot, fdvInPairedWei, MASK_160 } from "@/lib/pool";

export const revalidate = 0;

// Light in-memory cache so the grid doesn't re-scan logs on every request.
// (PENDING.md: move to Redis + a dedicated indexer for multi-instance + history.)
let cache: { at: number; coins: Coin[] } | null = null;
const TTL_MS = 15_000;

const DEPLOY_BLOCK = BigInt(process.env.NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK ?? "0");

const extsloadAbi = [
  {
    type: "function",
    name: "extsload",
    stateMutability: "view",
    inputs: [{ name: "slot", type: "bytes32" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
] as const;

function fmtAmount(wei: bigint, unit: string): string {
  const v = Number(formatEther(wei));
  if (v === 0) return "—";
  if (v < 0.0001) return `<0.0001 ${unit}`;
  if (v >= 1000) return `${Math.round(v).toLocaleString()} ${unit}`;
  return `${v.toFixed(4)} ${unit}`;
}

async function loadLiveCoins(): Promise<Coin[]> {
  const { launchFactory: factory, hookImplementation: hook, poolManager } = getPourAddresses();
  if (!factory || !hook) return [];

  const client = createPublicClient({ chain: activeChain, transport: http() });
  const rwaTokens = getLaunchableRwaTokens(activeChain.id);

  const logs = await client.getLogs({
    address: factory,
    event: pourLaunchFactoryAbi.find(
      (x) => x.type === "event" && x.name === "TokenLaunched"
    ) as never,
    fromBlock: DEPLOY_BLOCK,
    toBlock: "latest",
  });

  async function sqrtPrice(poolId: Hex): Promise<bigint> {
    try {
      const slot0 = (await client.readContract({
        abi: extsloadAbi,
        address: poolManager,
        functionName: "extsload",
        args: [poolStateSlot(poolId)],
      })) as Hex;
      return BigInt(slot0) & MASK_160;
    } catch {
      return 0n;
    }
  }

  const coins: Coin[] = [];
  for (const log of logs) {
    const args = (
      log as unknown as {
        args: { token: Address; poolId: Hex; totalSupply: bigint };
      }
    ).args;
    const token = args.token;

    let symbol = "TKN";
    try {
      symbol = (await client.readContract({
        abi: erc20Abi,
        address: token,
        functionName: "symbol",
      })) as string;
    } catch {
      /* keep default */
    }

    const coin: Coin = {
      address: token,
      name: symbol,
      symbol,
      image: "",
      method: "RWA",
      marketCap: "—",
      change: "",
      up: true,
    };

    // ETH-paired?
    const ethPool = buildPool(token, "0x0000000000000000000000000000000000000000", hook);
    if (ethPool.poolId.toLowerCase() === args.poolId.toLowerCase()) {
      coin.method = "ETH";
      const sp = await sqrtPrice(args.poolId);
      coin.marketCap = fmtAmount(fdvInPairedWei(args.totalSupply, sp, ethPool.isPairedCurrency0), "ETH");
    } else {
      // Otherwise, find which configured RWA asset it's paired with.
      for (const rwa of rwaTokens) {
        if (!rwa.address) continue;
        const p = buildPool(token, rwa.address, hook);
        if (p.poolId.toLowerCase() === args.poolId.toLowerCase()) {
          coin.method = `${rwa.symbol}-RWA`;
          coin.pairedAsset = rwa.address;
          coin.pairedSymbol = rwa.symbol;
          coin.pairedDecimals = rwa.decimals ?? 18;
          const sp = await sqrtPrice(args.poolId);
          coin.marketCap = fmtAmount(fdvInPairedWei(args.totalSupply, sp, p.isPairedCurrency0), rwa.symbol);
          break;
        }
      }
    }

    coins.push(coin);
  }

  // Newest first. Empty when nothing has launched yet — no mock data.
  return coins.reverse();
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
      coins = await loadLiveCoins();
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
