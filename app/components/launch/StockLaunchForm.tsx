"use client";

import { useMemo, useState } from "react";
import {
  useAccount,
  useChainId,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { parseUnits, parseEventLogs, type Address } from "viem";
import {
  CustodyMode,
  DEFAULT_SUPPLY,
  PROTOCOL_FEE_BPS,
  MIN_SWAP_FEE_BPS,
  MAX_SWAP_FEE_BPS,
  MIN_SWAP_FEE_PCT,
  MAX_SWAP_FEE_PCT,
  pctToBps,
  splitFee,
} from "@/config/launch";
import { activeChain } from "@/config/chains";
import { getLaunchableRwaTokens } from "@/config/rwaTokens";
import { getPourAddresses, isLaunchEnabled } from "@/lib/contracts";
import { pourLaunchFactoryAbi } from "@/lib/abis/pourLaunchFactory";
import { erc20Abi } from "@/lib/abis/erc20";
import { pinTokenMetadata } from "@/lib/ipfs";

type Status =
  | { kind: "idle" }
  | { kind: "working"; step: string }
  | { kind: "error"; message: string }
  | { kind: "success"; token: Address };

const feePct = (bps: number) => `${(bps / 100).toFixed(2)}%`;

export default function StockLaunchForm({ onClose }: { onClose: () => void }) {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain } = useSwitchChain();
  const { openConnectModal } = useConnectModal();
  const { writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient();

  const assets = getLaunchableRwaTokens(activeChain.id);
  const factory = getPourAddresses().launchFactory;
  const launchEnabled = isLaunchEnabled() && assets.length > 0;
  const wrongNetwork = isConnected && chainId !== activeChain.id;

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [supply, setSupply] = useState(DEFAULT_SUPPLY.toString());
  const [buyFeePct, setBuyFeePct] = useState("1");
  const [sellFeePct, setSellFeePct] = useState("1");
  const [assetIdx, setAssetIdx] = useState(0);
  const [fundingAmount, setFundingAmount] = useState("100");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const asset = assets[assetIdx];
  const buyFeeBps = pctToBps(buyFeePct);
  const sellFeeBps = pctToBps(sellFeePct);
  const buySplit = splitFee(buyFeeBps);
  const sellSplit = splitFee(sellFeeBps);

  const fundingWei = useMemo(() => {
    if (!asset?.decimals) return 0n;
    try {
      return parseUnits(fundingAmount || "0", asset.decimals);
    } catch {
      return 0n;
    }
  }, [fundingAmount, asset]);

  const { data: allowance, refetch: refetchAllowance } = useReadContract({
    abi: erc20Abi,
    address: asset?.address,
    functionName: "allowance",
    args: address && factory ? [address, factory] : undefined,
    query: { enabled: Boolean(asset?.address && address && factory) },
  });

  const needsApproval = fundingWei > 0n && (allowance ?? 0n) < fundingWei;
  const working = status.kind === "working";

  function validate(): string | null {
    if (name.trim().length === 0) return "Name is required";
    if (!/^[A-Za-z0-9]{2,11}$/.test(symbol.trim())) return "Symbol: 2-11 letters/digits";
    if (buyFeeBps < MIN_SWAP_FEE_BPS || buyFeeBps > MAX_SWAP_FEE_BPS)
      return `Buy fee must be ${MIN_SWAP_FEE_PCT}%–${MAX_SWAP_FEE_PCT}%`;
    if (sellFeeBps < MIN_SWAP_FEE_BPS || sellFeeBps > MAX_SWAP_FEE_BPS)
      return `Sell fee must be ${MIN_SWAP_FEE_PCT}%–${MAX_SWAP_FEE_PCT}%`;
    try {
      if (parseUnits(supply || "0", 18) <= 0n) return "Supply must be positive";
    } catch {
      return "Invalid supply";
    }
    if (fundingWei <= 0n) return "Funding amount must be positive";
    return null;
  }

  async function onApprove() {
    if (!asset?.address || !factory) return;
    try {
      setStatus({ kind: "working", step: `Approving ${asset.symbol}…` });
      const hash = await writeContractAsync({
        abi: erc20Abi,
        address: asset.address,
        functionName: "approve",
        args: [factory, fundingWei],
      });
      await publicClient!.waitForTransactionReceipt({ hash });
      await refetchAllowance();
      setStatus({ kind: "idle" });
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message.split("\n")[0] : "Approval failed" });
    }
  }

  async function onLaunch() {
    if (!isConnected) return openConnectModal?.();
    if (wrongNetwork) return switchChain({ chainId: activeChain.id });
    const err = validate();
    if (err) return setStatus({ kind: "error", message: err });
    if (!factory || !asset?.address || !address) {
      return setStatus({ kind: "error", message: "Stock launches aren't enabled on this chain yet" });
    }
    try {
      setStatus({ kind: "working", step: "Pinning metadata to IPFS…" });
      const metadataURI = await pinTokenMetadata(
        { name: name.trim(), symbol: symbol.trim(), description: description.trim() },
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
        transferTaxBps: 0,
        rewardWallets: [address],
        rewardShareBps: [10_000],
        custodyMode: CustodyMode.Unlocked,
      } as const;

      const hash = await writeContractAsync({
        abi: pourLaunchFactoryAbi,
        address: factory,
        functionName: "launchWithToken",
        args: [params, asset.address, fundingWei],
      });
      setStatus({ kind: "working", step: "Launching on-chain…" });
      const receipt = await publicClient!.waitForTransactionReceipt({ hash });
      const logs = parseEventLogs({ abi: pourLaunchFactoryAbi, logs: receipt.logs, eventName: "TokenLaunched" });
      const token = (logs[0]?.args as { token?: Address } | undefined)?.token;
      if (!token) throw new Error("Launched, but could not read the token address");
      setStatus({ kind: "success", token });
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message.split("\n")[0] : "Launch failed" });
    }
  }

  if (status.kind === "success") {
    return (
      <div className="lf-success">
        <div className="lf-success-badge">✓</div>
        <h3>{name} is live</h3>
        <p>Backed by {asset?.symbol}, tradable now.</p>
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
        : needsApproval
          ? `Approve ${asset?.symbol ?? "asset"}`
          : "Launch token";

  return (
    <div className="lf">
      {!launchEnabled && (
        <div className="lf-note lf-note-warn">
          No tokenized stocks are configured for {activeChain.name} yet. Add their addresses in
          <code> config/rwaTokens.ts</code> to enable this path. (See PENDING.md)
        </div>
      )}

      <div className="lf-grid lf-grid-identity">
        <div className="lf-image">
          <label className="lf-image-drop">
            <input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
              hidden
            />
            <span className="lf-image-placeholder">
              <b>{imageFile ? imageFile.name : "Add an image"}</b>
              <em>PNG, JPEG, GIF or WebP</em>
            </span>
          </label>
        </div>
        <div className="lf-identity-fields">
          <div className="lf-row2">
            <label className="lf-field">
              <span className="lf-label">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="My token" />
            </label>
            <label className="lf-field">
              <span className="lf-label">Symbol</span>
              <input value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="TKN" maxLength={11} />
            </label>
          </div>
          <label className="lf-field">
            <span className="lf-label">Description</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this token for?" rows={2} />
          </label>
          <label className="lf-field">
            <span className="lf-label">Supply</span>
            <input value={supply} onChange={(e) => setSupply(e.target.value.replace(/[^0-9]/g, ""))} />
          </label>
        </div>
      </div>

      <div className="lf-grid lf-grid-2col">
        <div className="lf-panel">
          <div className="lf-panel-title">Backing asset</div>
          <label className="lf-field">
            <span className="lf-label">Tokenized stock</span>
            <select value={assetIdx} onChange={(e) => setAssetIdx(Number(e.target.value))} disabled={assets.length === 0}>
              {assets.length === 0 ? (
                <option>None configured</option>
              ) : (
                assets.map((a, i) => (
                  <option key={a.symbol} value={i}>
                    {a.symbol} — {a.name}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="lf-field">
            <span className="lf-label">Amount to back with</span>
            <input value={fundingAmount} onChange={(e) => setFundingAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          </label>
        </div>

        <div className="lf-panel">
          <div className="lf-panel-title">Swap fees</div>
          <div className="lf-row2">
            <label className="lf-field">
              <span className="lf-label">Buy fee (%)</span>
              <input
                value={buyFeePct}
                onChange={(e) => setBuyFeePct(e.target.value.replace(/[^0-9.]/g, ""))}
                inputMode="decimal"
                placeholder="1.0"
              />
            </label>
            <label className="lf-field">
              <span className="lf-label">Sell fee (%)</span>
              <input
                value={sellFeePct}
                onChange={(e) => setSellFeePct(e.target.value.replace(/[^0-9.]/g, ""))}
                inputMode="decimal"
                placeholder="1.0"
              />
            </label>
          </div>
          <div className="lf-feebreak">
            <span>Creator buy <b>{feePct(buySplit.creatorBps)}</b></span>
            <span>Creator sell <b>{feePct(sellSplit.creatorBps)}</b></span>
            <span>Protocol <b>{feePct(PROTOCOL_FEE_BPS)}</b></span>
          </div>
        </div>
      </div>

      {status.kind === "error" && <div className="lf-note lf-note-err">{status.message}</div>}

      <div className="lf-footer">
        <span className="lf-fine">
          Creator fee goes to your wallet. Fixed supply, locked liquidity, immutable fees.
        </span>
        <button
          className="btn btn-primary"
          disabled={working || (launchEnabled === false && isConnected && !wrongNetwork)}
          onClick={() => (needsApproval && isConnected && !wrongNetwork ? onApprove() : onLaunch())}
        >
          {primaryLabel}
        </button>
      </div>
    </div>
  );
}
