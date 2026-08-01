"use client";

import { useMemo, useState } from "react";
import {
  useAccount,
  useBalance,
  useChainId,
  usePublicClient,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { parseEther, parseUnits, parseEventLogs, formatEther, type Address } from "viem";
import {
  CustodyMode,
  DEFAULT_SUPPLY,
  MIN_INITIAL_BUY_WEI,
  PROTOCOL_FEE_BPS,
  MIN_SWAP_FEE_BPS,
  MAX_SWAP_FEE_BPS,
  MIN_SWAP_FEE_PCT,
  MAX_SWAP_FEE_PCT,
  pctToBps,
  IMAGE_ACCEPTED_TYPES,
  IMAGE_MAX_BYTES,
  splitFee,
  type RewardRecipient,
} from "@/config/launch";
import { activeChain } from "@/config/chains";
import { getPourAddresses, isLaunchEnabled } from "@/lib/contracts";
import { pourLaunchFactoryAbi } from "@/lib/abis/pourLaunchFactory";
import { pinTokenMetadata } from "@/lib/ipfs";

type Status =
  | { kind: "idle" }
  | { kind: "working"; step: string }
  | { kind: "error"; message: string }
  | { kind: "success"; token: Address };

function feePct(bps: number) {
  return `${(bps / 100).toFixed(2)}%`;
}

export default function LaunchForm({ onClose }: { onClose: () => void }) {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain } = useSwitchChain();
  const { openConnectModal } = useConnectModal();
  const { writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient();
  const { data: balance } = useBalance({ address });

  const launchEnabled = isLaunchEnabled();
  const wrongNetwork = isConnected && chainId !== activeChain.id;

  // --- form state -----------------------------------------------------------
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [social, setSocial] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>("");
  const [imageError, setImageError] = useState<string>("");
  const [supply, setSupply] = useState(DEFAULT_SUPPLY.toString());
  const [buyFeePct, setBuyFeePct] = useState("1");
  const [sellFeePct, setSellFeePct] = useState("1");
  const [transferTaxBps] = useState(0);
  const [rewardMode, setRewardMode] = useState<"all" | "split">("all");
  const [splitRows, setSplitRows] = useState<{ wallet: string; pct: string }[]>([
    { wallet: "", pct: "100" },
  ]);
  const [custodyMode, setCustodyMode] = useState<CustodyMode>(CustodyMode.Unlocked);
  const [initialBuyEth, setInitialBuyEth] = useState("0.001");

  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const buyFeeBps = pctToBps(buyFeePct);
  const sellFeeBps = pctToBps(sellFeePct);
  const buySplit = splitFee(buyFeeBps);
  const sellSplit = splitFee(sellFeeBps);

  // reward allocation total (bps) for the split UI
  const splitTotalBps = useMemo(
    () => splitRows.reduce((s, r) => s + Math.round((parseFloat(r.pct) || 0) * 100), 0),
    [splitRows]
  );

  function onPickImage(file: File | null) {
    setImageError("");
    if (!file) {
      setImageFile(null);
      setImagePreview("");
      return;
    }
    if (!IMAGE_ACCEPTED_TYPES.includes(file.type as (typeof IMAGE_ACCEPTED_TYPES)[number])) {
      setImageError("Use PNG, JPEG, GIF or WebP");
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      setImageError("Image must be under 5MB");
      return;
    }
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
  }

  function buildRewards(): RewardRecipient[] | { error: string } {
    if (rewardMode === "all") {
      if (!address) return { error: "Connect a wallet" };
      return [{ wallet: address, shareBps: 10_000 }];
    }
    const rows = splitRows.map((r) => ({
      wallet: r.wallet.trim() as Address,
      shareBps: Math.round((parseFloat(r.pct) || 0) * 100),
    }));
    for (const r of rows) {
      if (!/^0x[a-fA-F0-9]{40}$/.test(r.wallet)) return { error: "Invalid reward wallet address" };
      if (r.shareBps <= 0) return { error: "Reward shares must be positive" };
    }
    if (rows.reduce((s, r) => s + r.shareBps, 0) !== 10_000)
      return { error: "Reward shares must total 100%" };
    return rows;
  }

  function validate(): string | null {
    if (name.trim().length === 0) return "Name is required";
    if (!/^[A-Za-z0-9]{2,11}$/.test(symbol.trim())) return "Symbol: 2-11 letters/digits";
    if (buyFeeBps < MIN_SWAP_FEE_BPS || buyFeeBps > MAX_SWAP_FEE_BPS)
      return `Buy fee must be ${MIN_SWAP_FEE_PCT}%–${MAX_SWAP_FEE_PCT}%`;
    if (sellFeeBps < MIN_SWAP_FEE_BPS || sellFeeBps > MAX_SWAP_FEE_BPS)
      return `Sell fee must be ${MIN_SWAP_FEE_PCT}%–${MAX_SWAP_FEE_PCT}%`;
    let supplyWei: bigint;
    try {
      supplyWei = parseUnits(supply || "0", 18);
    } catch {
      return "Invalid supply";
    }
    if (supplyWei <= 0n) return "Supply must be positive";
    let buyWei: bigint;
    try {
      buyWei = parseEther(initialBuyEth || "0");
    } catch {
      return "Invalid initial buy";
    }
    if (buyWei < MIN_INITIAL_BUY_WEI)
      return `Initial buy must be at least ${formatEther(MIN_INITIAL_BUY_WEI)} ETH`;
    const rewards = buildRewards();
    if ("error" in rewards) return rewards.error;
    return null;
  }

  async function onSubmit() {
    setStatus({ kind: "idle" });
    if (!isConnected) {
      openConnectModal?.();
      return;
    }
    if (wrongNetwork) {
      switchChain({ chainId: activeChain.id });
      return;
    }
    const err = validate();
    if (err) {
      setStatus({ kind: "error", message: err });
      return;
    }
    const factory = getPourAddresses().launchFactory;
    if (!factory) {
      setStatus({ kind: "error", message: "Contracts not deployed on this chain yet" });
      return;
    }

    const rewards = buildRewards() as RewardRecipient[];
    try {
      setStatus({ kind: "working", step: "Pinning metadata to IPFS…" });
      const metadataURI = await pinTokenMetadata(
        {
          name: name.trim(),
          symbol: symbol.trim(),
          description: description.trim(),
          website: website.trim() || undefined,
          social: social.trim() || undefined,
        },
        imageFile
      );

      setStatus({ kind: "working", step: "Confirm in your wallet…" });
      const params = {
        name: name.trim(),
        symbol: symbol.trim(),
        metadataURI,
        totalSupply: parseUnits(supply, 18),
        buyFeeBps,
        sellFeeBps,
        transferTaxBps,
        rewardWallets: rewards.map((r) => r.wallet),
        rewardShareBps: rewards.map((r) => r.shareBps),
        custodyMode,
      } as const;

      const hash = await writeContractAsync({
        abi: pourLaunchFactoryAbi,
        address: factory,
        functionName: "launchWithEth",
        args: [params],
        value: parseEther(initialBuyEth),
      });

      setStatus({ kind: "working", step: "Launching on-chain…" });
      const receipt = await publicClient!.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({
        abi: pourLaunchFactoryAbi,
        logs: receipt.logs,
        eventName: "TokenLaunched",
      });
      const token = (logs[0]?.args as { token?: Address } | undefined)?.token;
      if (!token) throw new Error("Launched, but could not read the token address from logs");
      setStatus({ kind: "success", token });
    } catch (e) {
      const message =
        e instanceof Error ? e.message.split("\n")[0] : "Launch failed. Please try again.";
      setStatus({ kind: "error", message });
    }
  }

  const working = status.kind === "working";

  // --- success view ---------------------------------------------------------
  if (status.kind === "success") {
    return (
      <div className="lf-success">
        <div className="lf-success-badge">✓</div>
        <h3>{name} is live</h3>
        <p>Your token launched with its own hook and is tradable now.</p>
        <div className="lf-actions">
          <a className="btn btn-primary" href={`/coin/${status.token}`}>
            View coin
          </a>
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  const primaryLabel = !isConnected
    ? "Connect wallet"
    : wrongNetwork
      ? `Switch to ${activeChain.name}`
      : working
        ? status.step
        : "Launch token";

  return (
    <div className="lf">
      {!launchEnabled && (
        <div className="lf-note lf-note-warn">
          Contracts aren&apos;t deployed on {activeChain.name} yet — the form works, but
          launching is disabled until the factory is live. (See PENDING.md)
        </div>
      )}

      {/* Identity */}
      <div className="lf-grid lf-grid-identity">
        <div className="lf-image">
          <label className="lf-image-drop">
            <input
              type="file"
              accept={IMAGE_ACCEPTED_TYPES.join(",")}
              onChange={(e) => onPickImage(e.target.files?.[0] ?? null)}
              hidden
            />
            {imagePreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imagePreview} alt="token" className="lf-image-preview" />
            ) : (
              <span className="lf-image-placeholder">
                <b>Add an image</b>
                <em>PNG, JPEG, GIF or WebP · up to 5MB</em>
              </span>
            )}
          </label>
          {imageError && <span className="lf-field-err">{imageError}</span>}
          <p className="lf-image-hint">Pinned to IPFS on upload; the URL is stored onchain.</p>
        </div>

        <div className="lf-identity-fields">
          <div className="lf-row2">
            <Field label="Name">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="My token" />
            </Field>
            <Field label="Symbol">
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                placeholder="TKN"
                maxLength={11}
              />
            </Field>
          </div>
          <Field label="Description">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this token for?"
              rows={2}
            />
          </Field>
          <div className="lf-row3">
            <Field label="Website">
              <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" />
            </Field>
            <Field label="Social">
              <input value={social} onChange={(e) => setSocial(e.target.value)} placeholder="@handle" />
            </Field>
            <Field label="Supply">
              <input value={supply} onChange={(e) => setSupply(e.target.value.replace(/[^0-9]/g, ""))} />
            </Field>
          </div>
        </div>
      </div>

      {/* Fees + Rewards */}
      <div className="lf-grid lf-grid-2col">
        <div className="lf-panel">
          <div className="lf-panel-title">Swap fees</div>
          <div className="lf-row2">
            <Field label="Buy fee (%)">
              <input
                value={buyFeePct}
                onChange={(e) => setBuyFeePct(e.target.value.replace(/[^0-9.]/g, ""))}
                inputMode="decimal"
                placeholder="1.0"
              />
            </Field>
            <Field label="Sell fee (%)">
              <input
                value={sellFeePct}
                onChange={(e) => setSellFeePct(e.target.value.replace(/[^0-9.]/g, ""))}
                inputMode="decimal"
                placeholder="1.0"
              />
            </Field>
          </div>
          <p className="lf-fine">Any value from {MIN_SWAP_FEE_PCT}% to {MAX_SWAP_FEE_PCT}%.</p>
          <div className="lf-feebreak">
            <span>Creator buy <b>{feePct(buySplit.creatorBps)}</b></span>
            <span>Creator sell <b>{feePct(sellSplit.creatorBps)}</b></span>
            <span>Protocol <b>{feePct(PROTOCOL_FEE_BPS)}</b></span>
            <span>Transfer tax <b>{feePct(transferTaxBps)}</b></span>
          </div>
          <p className="lf-fine">
            Both fees are immutable after launch. The protocol&apos;s {feePct(PROTOCOL_FEE_BPS)} is
            deducted from the fee you pick, never added on top.
          </p>
        </div>

        <div className="lf-panel">
          <div className="lf-panel-title">Rewards</div>
          <div className="lf-toggle">
            <button
              className={rewardMode === "all" ? "on" : ""}
              onClick={() => setRewardMode("all")}
              type="button"
            >
              All to me
            </button>
            <button
              className={rewardMode === "split" ? "on" : ""}
              onClick={() => setRewardMode("split")}
              type="button"
            >
              Split
            </button>
          </div>
          {rewardMode === "all" ? (
            <p className="lf-fine">100% of the creator fee goes to your connected wallet.</p>
          ) : (
            <div className="lf-split">
              {splitRows.map((row, i) => (
                <div className="lf-split-row" key={i}>
                  <input
                    placeholder="0x wallet"
                    value={row.wallet}
                    onChange={(e) =>
                      setSplitRows((rs) =>
                        rs.map((r, j) => (j === i ? { ...r, wallet: e.target.value } : r))
                      )
                    }
                  />
                  <div className="lf-pct">
                    <input
                      value={row.pct}
                      onChange={(e) =>
                        setSplitRows((rs) =>
                          rs.map((r, j) =>
                            j === i ? { ...r, pct: e.target.value.replace(/[^0-9.]/g, "") } : r
                          )
                        )
                      }
                    />
                    <span>%</span>
                  </div>
                  {splitRows.length > 1 && (
                    <button
                      type="button"
                      className="lf-x"
                      aria-label="Remove wallet"
                      onClick={() => setSplitRows((rs) => rs.filter((_, j) => j !== i))}
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                className="lf-add"
                onClick={() => setSplitRows((rs) => [...rs, { wallet: "", pct: "0" }])}
              >
                + Add wallet
              </button>
              <div className={`lf-alloc ${splitTotalBps === 10_000 ? "ok" : "bad"}`}>
                {(splitTotalBps / 100).toFixed(2)}% of 100.00% allocated
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Custody + initial buy */}
      <div className="lf-grid lf-grid-2col">
        <div className="lf-panel">
          <div className="lf-panel-title">Initial buy custody</div>
          <Field label="Mode">
            <select value={custodyMode} onChange={(e) => setCustodyMode(Number(e.target.value))}>
              <option value={CustodyMode.Unlocked}>Unlocked</option>
              <option value={CustodyMode.Locked}>Locked</option>
            </select>
          </Field>
        </div>
        <div className="lf-panel">
          <div className="lf-panel-title">Initial buy</div>
          <div className="lf-buy">
            <div className="lf-buy-input">
              <input
                value={initialBuyEth}
                onChange={(e) => setInitialBuyEth(e.target.value.replace(/[^0-9.]/g, ""))}
              />
              <button
                type="button"
                className="lf-max"
                onClick={() => {
                  if (balance) {
                    const buffer = parseEther("0.0005");
                    const v = balance.value > buffer ? balance.value - buffer : 0n;
                    setInitialBuyEth(formatEther(v));
                  }
                }}
              >
                MAX
              </button>
            </div>
            <span className="lf-fine">Minimum {formatEther(MIN_INITIAL_BUY_WEI)} ETH</span>
          </div>
        </div>
      </div>

      {status.kind === "error" && <div className="lf-note lf-note-err">{status.message}</div>}

      <div className="lf-footer">
        <span className="lf-fine">
          Fixed supply, permanently locked liquidity, immutable fees. One transaction.
        </span>
        <button
          className="btn btn-primary"
          onClick={onSubmit}
          disabled={working || (launchEnabled === false && isConnected && !wrongNetwork)}
        >
          {primaryLabel}
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="lf-field">
      <span className="lf-label">{label}</span>
      {children}
    </label>
  );
}
