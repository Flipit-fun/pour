"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { formatUnits, parseAbiItem, zeroAddress, type Address } from "viem";
import { getPourAddresses } from "@/lib/contracts";
import { pourHookAbi } from "@/lib/abis/pourHook";
import { pourLaunchFactoryAbi } from "@/lib/abis/pourLaunchFactory";
import { buildPool, ethPaired, type Paired } from "@/lib/pool";

const DEPLOY_BLOCK = BigInt(process.env.NEXT_PUBLIC_FACTORY_DEPLOY_BLOCK ?? "0");

type LockRow = { id: bigint; amount: bigint; unlockAt: number };
type FeeRow = { currency: Address; amount: bigint; symbol: string; decimals: number };

/**
 * Claims panel: distribute the pool's accrued creator fees to the reward wallets, and claim a
 * matured "Locked" initial-buy allocation. Works for ETH- and stock-backed pools.
 */
export default function CoinClaims({
  tokenAddress,
  symbol,
  method,
  pairedAsset,
  pairedSymbol,
  pairedDecimals,
}: {
  tokenAddress: string;
  symbol: string;
  method: string;
  pairedAsset?: string;
  pairedSymbol?: string;
  pairedDecimals?: number;
}) {
  const { address, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  const { hookImplementation: hook, launchFactory: factory } = getPourAddresses();
  const token = tokenAddress as Address;

  const paired: Paired | null = useMemo(() => {
    if (method === "ETH") return ethPaired;
    if (pairedAsset) {
      return { address: pairedAsset as Address, symbol: pairedSymbol ?? "RWA", decimals: pairedDecimals ?? 18 };
    }
    return null;
  }, [method, pairedAsset, pairedSymbol, pairedDecimals]);

  const pool = useMemo(
    () => (paired && hook ? buildPool(token, paired.address, hook as Address) : null),
    [token, paired, hook]
  );
  const enabled = Boolean(hook && factory && pool && token.startsWith("0x"));

  const [fees, setFees] = useState<FeeRow[]>([]);
  const [locks, setLocks] = useState<LockRow[]>([]);
  const [busy, setBusy] = useState<string>("");

  const labelFor = useCallback(
    (currency: Address): { symbol: string; decimals: number } => {
      if (currency === zeroAddress) return { symbol: "ETH", decimals: 18 };
      if (currency.toLowerCase() === token.toLowerCase()) return { symbol, decimals: 18 };
      return { symbol: paired?.symbol ?? "RWA", decimals: paired?.decimals ?? 18 };
    },
    [token, symbol, paired]
  );

  const load = useCallback(async () => {
    if (!enabled || !publicClient || !pool) return;
    try {
      const currencies = [pool.currency0, pool.currency1];
      const rows: FeeRow[] = [];
      for (const c of currencies) {
        const amt = (await publicClient.readContract({
          abi: pourHookAbi,
          address: hook as Address,
          functionName: "creatorFees",
          args: [pool.poolId, c],
        })) as bigint;
        if (amt > 0n) {
          const { symbol: s, decimals } = labelFor(c);
          rows.push({ currency: c, amount: amt, symbol: s, decimals });
        }
      }
      setFees(rows);
    } catch {
      setFees([]);
    }

    if (!address) return setLocks([]);
    try {
      const logs = await publicClient.getLogs({
        address: factory as Address,
        event: parseAbiItem(
          "event LockCreated(uint256 indexed lockId, address indexed beneficiary, address token, uint256 amount, uint64 unlockAt)"
        ),
        args: { beneficiary: address },
        fromBlock: DEPLOY_BLOCK,
        toBlock: "latest",
      });
      const rows: LockRow[] = [];
      for (const log of logs) {
        const a = (log as unknown as { args: { lockId: bigint; token: Address } }).args;
        if (a.token.toLowerCase() !== token.toLowerCase()) continue;
        const l = (await publicClient.readContract({
          abi: pourLaunchFactoryAbi,
          address: factory as Address,
          functionName: "locks",
          args: [a.lockId],
        })) as readonly [Address, Address, bigint, bigint, boolean];
        if (!l[4] && l[2] > 0n) rows.push({ id: a.lockId, amount: l[2], unlockAt: Number(l[3]) });
      }
      setLocks(rows);
    } catch {
      setLocks([]);
    }
  }, [enabled, publicClient, pool, hook, factory, token, address, labelFor]);

  useEffect(() => {
    load();
  }, [load]);

  async function distribute() {
    if (!hook || !pool) return;
    try {
      setBusy("distribute");
      for (const f of fees) {
        const hash = await writeContractAsync({
          abi: pourHookAbi,
          address: hook as Address,
          functionName: "distributeCreator",
          args: [pool.key, f.currency],
        });
        await publicClient!.waitForTransactionReceipt({ hash });
      }
      await load();
    } catch {
      /* ignore */
    } finally {
      setBusy("");
    }
  }

  async function claim(id: bigint) {
    if (!factory) return;
    try {
      setBusy(`claim-${id}`);
      const hash = await writeContractAsync({
        abi: pourLaunchFactoryAbi,
        address: factory as Address,
        functionName: "claimLock",
        args: [id],
      });
      await publicClient!.waitForTransactionReceipt({ hash });
      await load();
    } catch {
      /* ignore */
    } finally {
      setBusy("");
    }
  }

  if (!enabled || (fees.length === 0 && locks.length === 0)) return null;
  const now = Math.floor(Date.now() / 1000);

  return (
    <div className="claims">
      {fees.length > 0 && (
        <div className="claims-card">
          <div className="claims-head">
            <span className="claims-title">Unclaimed creator rewards</span>
            <span className="claims-amt">
              {fees.map((f) => (
                <b key={f.currency}>
                  {Number(formatUnits(f.amount, f.decimals)).toFixed(f.decimals === 18 ? 6 : 4)} {f.symbol}
                </b>
              ))}
            </span>
          </div>
          <p className="claims-fine">Sends accrued fees to the launch&apos;s reward wallets.</p>
          <button className="btn btn-primary" onClick={distribute} disabled={busy === "distribute"}>
            {busy === "distribute" ? "Distributing…" : "Distribute rewards"}
          </button>
        </div>
      )}

      {locks.map((l) => {
        const matured = now >= l.unlockAt;
        return (
          <div className="claims-card" key={l.id.toString()}>
            <div className="claims-head">
              <span className="claims-title">Your locked allocation</span>
              <span className="claims-amt">
                <b>
                  {Number(formatUnits(l.amount, 18)).toFixed(4)} {symbol}
                </b>
              </span>
            </div>
            <p className="claims-fine">
              {matured ? "Unlocked — ready to claim." : `Unlocks ${new Date(l.unlockAt * 1000).toLocaleDateString()}.`}
            </p>
            <button
              className="btn btn-primary"
              onClick={() => claim(l.id)}
              disabled={!isConnected || !matured || busy === `claim-${l.id}`}
            >
              {busy === `claim-${l.id}` ? "Claiming…" : matured ? "Claim" : "Locked"}
            </button>
          </div>
        );
      })}
    </div>
  );
}
