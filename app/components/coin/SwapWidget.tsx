"use client";

import { useEffect, useMemo, useState } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { parseUnits, formatUnits, zeroAddress, type Address, type Hex } from "viem";
import { getPourAddresses } from "@/lib/contracts";
import { pourSwapRouterAbi } from "@/lib/abis/pourSwapRouter";
import { erc20Abi } from "@/lib/abis/erc20";
import { buildPool, poolStateSlot, ethPaired, Q192, MASK_160, type Paired } from "@/lib/pool";
import { v4QuoterAbi } from "@/lib/abis/quoter";
import { getContracts } from "@/config/contracts";
import { activeChain } from "@/config/chains";

const extsloadAbi = [
  {
    type: "function",
    name: "extsload",
    stateMutability: "view",
    inputs: [{ name: "slot", type: "bytes32" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
] as const;

type Status =
  | { kind: "idle" }
  | { kind: "working"; step: string }
  | { kind: "error"; message: string }
  | { kind: "done" };

const TOKEN_DECIMALS = 18;

/**
 * Buy/sell widget for a Pour pool, routed through PourSwapRouter. Works for both ETH-paired
 * and stock-backed (RWA) pools. Quote is via on-chain simulation (exact) with a spot-price
 * fallback, protected by a slippage-based minOut.
 */
export default function SwapWidget({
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
  const { openConnectModal } = useConnectModal();
  const { writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient();

  const { swapRouter, hookImplementation: hook, poolManager } = getPourAddresses();
  const token = tokenAddress as Address;

  const paired: Paired | null = useMemo(() => {
    if (method === "ETH") return ethPaired;
    if (pairedAsset) {
      return { address: pairedAsset as Address, symbol: pairedSymbol ?? "RWA", decimals: pairedDecimals ?? 18 };
    }
    return null;
  }, [method, pairedAsset, pairedSymbol, pairedDecimals]);

  const enabled = Boolean(swapRouter && hook && paired && token.startsWith("0x"));

  const pool = useMemo(
    () => (paired && hook ? buildPool(token, paired.address, hook as Address) : null),
    [token, paired, hook]
  );

  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState("8");
  const [sqrtPriceX96, setSqrtPriceX96] = useState<bigint | null>(null);
  const [quoteOut, setQuoteOut] = useState<bigint | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  // Buy = acquire the token (pay paired). zeroForOne means paying currency0.
  const zeroForOne = pool ? (side === "buy" ? pool.isPairedCurrency0 : !pool.isPairedCurrency0) : true;
  const inDecimals = side === "buy" ? (paired?.decimals ?? 18) : TOKEN_DECIMALS;
  const outDecimals = side === "buy" ? TOKEN_DECIMALS : (paired?.decimals ?? 18);
  const inputIsNative = Boolean(paired && paired.address === zeroAddress && side === "buy");
  const inLabel = side === "buy" ? paired?.symbol ?? "" : symbol;
  const outLabel = side === "buy" ? symbol : paired?.symbol ?? "";

  const inWei = useMemo(() => {
    try {
      return amount ? parseUnits(amount, inDecimals) : 0n;
    } catch {
      return 0n;
    }
  }, [amount, inDecimals]);

  // Read spot price.
  useEffect(() => {
    if (!enabled || !publicClient || !pool) return;
    let cancelled = false;
    (async () => {
      try {
        const slot0 = (await publicClient.readContract({
          abi: extsloadAbi,
          address: poolManager,
          functionName: "extsload",
          args: [poolStateSlot(pool.poolId)],
        })) as Hex;
        if (!cancelled) setSqrtPriceX96(BigInt(slot0) & MASK_160);
      } catch {
        if (!cancelled) setSqrtPriceX96(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, publicClient, pool, poolManager]);

  // Exact quote via simulation (falls back to spot when it can't simulate, e.g. unapproved sells).
  useEffect(() => {
    if (!enabled || !swapRouter || !address || !publicClient || !pool || inWei <= 0n) {
      setQuoteOut(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { result } = await publicClient.simulateContract({
          abi: pourSwapRouterAbi,
          address: swapRouter,
          functionName: "swapExactIn",
          args: [pool.key, zeroForOne, inWei, 0n, address],
          value: inputIsNative ? inWei : 0n,
          account: address,
        });
        if (!cancelled) return setQuoteOut(result as bigint);
      } catch {
        /* router sim needs funds/approval — fall through to the Quoter */
      }
      // Exact quote via the v4 Quoter (no funds/approval needed) — covers sells / RWA.
      const quoter = getContracts(activeChain.id).uniswapV4.quoter;
      if (quoter) {
        try {
          const { result } = await publicClient.simulateContract({
            abi: v4QuoterAbi,
            address: quoter,
            functionName: "quoteExactInputSingle",
            args: [{ poolKey: pool.key, zeroForOne, exactAmount: inWei, hookData: "0x" }],
            account: address,
          });
          if (!cancelled) return setQuoteOut((result as readonly [bigint, bigint])[0]);
        } catch {
          /* fall back to spot */
        }
      }
      if (!cancelled) setQuoteOut(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, swapRouter, address, publicClient, pool, inWei, zeroForOne, inputIsNative]);

  const spotOut = useMemo(() => {
    if (inWei <= 0n || !sqrtPriceX96 || sqrtPriceX96 <= 0n) return 0n;
    const sq = sqrtPriceX96 * sqrtPriceX96;
    return zeroForOne ? (inWei * sq) / Q192 : (inWei * Q192) / sq;
  }, [inWei, sqrtPriceX96, zeroForOne]);

  const estOut = quoteOut ?? spotOut;
  const slippageBps = BigInt(Math.round((parseFloat(slippage) || 0) * 100));
  const minOut = estOut > 0n ? (estOut * (10_000n - slippageBps)) / 10_000n : 0n;

  async function onSwap() {
    if (!isConnected || !address) return openConnectModal?.();
    if (!enabled || !swapRouter || !pool) return;
    if (inWei <= 0n) return setStatus({ kind: "error", message: "Enter an amount" });

    try {
      if (!inputIsNative) {
        // ERC-20 input (any sell, or an RWA buy) needs an allowance for the router.
        const inputToken = (side === "buy" ? paired!.address : token) as Address;
        setStatus({ kind: "working", step: "Approving…" });
        const approveHash = await writeContractAsync({
          abi: erc20Abi,
          address: inputToken,
          functionName: "approve",
          args: [swapRouter, inWei],
        });
        await publicClient!.waitForTransactionReceipt({ hash: approveHash });
      }

      setStatus({ kind: "working", step: "Confirm swap…" });
      const hash = await writeContractAsync({
        abi: pourSwapRouterAbi,
        address: swapRouter,
        functionName: "swapExactIn",
        args: [pool.key, zeroForOne, inWei, minOut, address],
        value: inputIsNative ? inWei : 0n,
      });
      setStatus({ kind: "working", step: "Swapping…" });
      await publicClient!.waitForTransactionReceipt({ hash });
      setStatus({ kind: "done" });
      setAmount("");
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message.split("\n")[0] : "Swap failed" });
    }
  }

  const working = status.kind === "working";

  return (
    <div className="swapw">
      <div className="swapw-tabs">
        <button className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>
          Buy
        </button>
        <button className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>
          Sell
        </button>
      </div>

      <label className="swapw-field">
        <span>You pay</span>
        <div className="swapw-input">
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
            placeholder="0.0"
            inputMode="decimal"
            disabled={!enabled}
          />
          <span className="swapw-cur">{inLabel}</span>
        </div>
      </label>

      <div className="swapw-arrow">↓</div>

      <label className="swapw-field">
        <span>You receive (est.)</span>
        <div className="swapw-input">
          <input
            value={estOut > 0n ? Number(formatUnits(estOut, outDecimals)).toFixed(6) : ""}
            placeholder="—"
            readOnly
          />
          <span className="swapw-cur">{outLabel}</span>
        </div>
      </label>

      {enabled && (
        <label className="swapw-slippage">
          <span>Max slippage</span>
          <div>
            <input
              value={slippage}
              onChange={(e) => setSlippage(e.target.value.replace(/[^0-9.]/g, ""))}
              inputMode="decimal"
            />
            <span>%</span>
          </div>
        </label>
      )}

      {!enabled && (
        <p className="swapw-note">
          Trading isn&apos;t available for this coin yet. (PENDING.md)
        </p>
      )}

      {status.kind === "error" && <p className="swapw-note swapw-err">{status.message}</p>}
      {status.kind === "done" && <p className="swapw-note swapw-ok">Swap complete.</p>}

      <button
        className="btn btn-primary swapw-cta"
        disabled={enabled ? working : !isConnected ? false : true}
        onClick={() => (!isConnected ? openConnectModal?.() : onSwap())}
      >
        {!isConnected
          ? "Connect wallet"
          : !enabled
            ? "Trading unavailable"
            : working
              ? status.step
              : `${side === "buy" ? "Buy" : "Sell"} ${symbol}`}
      </button>
    </div>
  );
}
