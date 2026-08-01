import { createPublicClient, http, zeroAddress, type Address, type Hex } from "viem";
import { activeChain } from "@/config/chains";
import { getPourAddresses } from "@/lib/contracts";
import { getLaunchableRwaTokens } from "@/config/rwaTokens";
import { pourLaunchFactoryAbi } from "@/lib/abis/pourLaunchFactory";
import { erc20Abi } from "@/lib/abis/erc20";
import { buildPool, poolStateSlot, fdvInPairedWei, MASK_160 } from "@/lib/pool";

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

export type LaunchInfo = {
  token: Address;
  symbol: string;
  method: string; // "ETH" | "<SYMBOL>-RWA"
  pairedAsset?: Address;
  pairedSymbol?: string;
  pairedDecimals?: number;
  /** FDV denominated in the paired asset (wei). 0 when price unknown. */
  fdvWei: bigint;
  /** Unit label for the FDV ("ETH" or the paired symbol). */
  unit: string;
};

/** Optional dedicated RPC override (see PENDING.md) — falls back to the chain's public RPC. */
export function publicClient() {
  const rpc = process.env.RPC_URL || process.env.NEXT_PUBLIC_RPC_URL;
  return createPublicClient({ chain: activeChain, transport: http(rpc || undefined) });
}

export type ResolvedPool = { poolId: Hex; isPairedCurrency0: boolean; unit: string } | null;

/** Determines which pool a token trades in (ETH or a configured RWA) by checking init state. */
export async function resolvePoolForToken(token: Address): Promise<ResolvedPool> {
  const { hookImplementation: hook, poolManager } = getPourAddresses();
  if (!hook) return null;
  const client = publicClient();

  async function initialized(poolId: Hex): Promise<boolean> {
    try {
      const slot0 = (await client.readContract({
        abi: extsloadAbi,
        address: poolManager,
        functionName: "extsload",
        args: [poolStateSlot(poolId)],
      })) as Hex;
      return (BigInt(slot0) & MASK_160) > 0n;
    } catch {
      return false;
    }
  }

  const eth = buildPool(token, zeroAddress, hook);
  if (await initialized(eth.poolId)) {
    return { poolId: eth.poolId, isPairedCurrency0: eth.isPairedCurrency0, unit: "ETH" };
  }
  for (const rwa of getLaunchableRwaTokens(activeChain.id)) {
    if (!rwa.address) continue;
    const p = buildPool(token, rwa.address, hook);
    if (await initialized(p.poolId)) {
      return { poolId: p.poolId, isPairedCurrency0: p.isPairedCurrency0, unit: rwa.symbol };
    }
  }
  return null;
}

/** Reads all TokenLaunched events and computes each launch's current FDV. Newest first. */
export async function loadLaunches(): Promise<LaunchInfo[]> {
  const { launchFactory: factory, hookImplementation: hook, poolManager } = getPourAddresses();
  if (!factory || !hook) return [];

  const client = publicClient();
  const rwaTokens = getLaunchableRwaTokens(activeChain.id);

  const logs = await client.getLogs({
    address: factory,
    event: pourLaunchFactoryAbi.find((x) => x.type === "event" && x.name === "TokenLaunched") as never,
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

  const out: LaunchInfo[] = [];
  for (const log of logs) {
    const args = (log as unknown as { args: { token: Address; poolId: Hex; totalSupply: bigint } }).args;
    const token = args.token;

    let symbol = "TKN";
    try {
      symbol = (await client.readContract({ abi: erc20Abi, address: token, functionName: "symbol" })) as string;
    } catch {
      /* keep default */
    }

    const info: LaunchInfo = { token, symbol, method: "RWA", fdvWei: 0n, unit: "" };

    const ethPool = buildPool(token, "0x0000000000000000000000000000000000000000", hook);
    if (ethPool.poolId.toLowerCase() === args.poolId.toLowerCase()) {
      info.method = "ETH";
      info.unit = "ETH";
      info.fdvWei = fdvInPairedWei(args.totalSupply, await sqrtPrice(args.poolId), ethPool.isPairedCurrency0);
    } else {
      for (const rwa of rwaTokens) {
        if (!rwa.address) continue;
        const p = buildPool(token, rwa.address, hook);
        if (p.poolId.toLowerCase() === args.poolId.toLowerCase()) {
          info.method = `${rwa.symbol}-RWA`;
          info.pairedAsset = rwa.address;
          info.pairedSymbol = rwa.symbol;
          info.pairedDecimals = rwa.decimals ?? 18;
          info.unit = rwa.symbol;
          info.fdvWei = fdvInPairedWei(args.totalSupply, await sqrtPrice(args.poolId), p.isPairedCurrency0);
          break;
        }
      }
    }

    out.push(info);
  }

  return out.reverse();
}
