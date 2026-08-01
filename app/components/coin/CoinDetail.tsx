"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Header from "../Header";
import Footer from "../Footer";
import LaunchModal from "../LaunchModal";
import { LaunchModalProvider } from "../LaunchModalContext";
import SwapWidget from "./SwapWidget";
import CoinClaims from "./CoinClaims";
import { activeChain } from "@/config/chains";
import { swatchFor, type Coin } from "@/lib/coins";

function shortAddr(a: string) {
  return a.startsWith("0x") && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export default function CoinDetail({ address }: { address: string }) {
  const [coin, setCoin] = useState<Coin | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/coins", { cache: "no-store" });
        const data = (await res.json()) as { coins: Coin[] };
        const found = data.coins.find((c) => c.address.toLowerCase() === address.toLowerCase());
        if (!cancelled) {
          setCoin(
            found ?? {
              address,
              name: shortAddr(address),
              symbol: "TKN",
              image: "",
              method: "ETH",
              marketCap: "—",
              change: "new",
              up: true,
            }
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address]);

  const isRealToken = address.startsWith("0x");
  const explorer = activeChain.blockExplorers?.default.url;

  return (
    <LaunchModalProvider>
      <Header />
      <main className="coinpage">
        <div className="wrap">
          <Link href="/#coins" className="coin-back">
            ← All coins
          </Link>

          {loading || !coin ? (
            <div className="coin-detail-skeleton" aria-busy="true" />
          ) : (
            <>
              <div className="coin-hero">
                <div className="coin-hero-id">
                  {coin.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="coin-hero-logo" src={coin.image} alt={coin.name} />
                  ) : (
                    <span className="coin-hero-logo" style={{ background: swatchFor(0) }}>
                      {coin.name[0]}
                    </span>
                  )}
                  <div>
                    <h1>{coin.name}</h1>
                    <span className="coin-hero-ticker">${coin.symbol}</span>
                  </div>
                  <span className="method coin-hero-method">{coin.method}</span>
                </div>

                <div className="coin-hero-stats">
                  <Stat label="Market cap" value={coin.marketCap} />
                  <Stat label="24h" value={coin.change} accent={coin.up ? "up" : "dn"} />
                </div>
              </div>

              <div className="coin-grid-2">
                <div className="coin-chart-panel">
                  <div className="coin-chart-placeholder">
                    <span>Price history</span>
                    <em>Chart populates once the indexer records swaps. (PENDING.md)</em>
                  </div>
                  {isRealToken && explorer && (
                    <div className="coin-meta">
                      <div className="coin-meta-row">
                        <span>Token</span>
                        <a href={`${explorer}/address/${address}`} target="_blank" rel="noreferrer">
                          {shortAddr(address)} ↗
                        </a>
                      </div>
                    </div>
                  )}
                </div>

                <SwapWidget
                  tokenAddress={address}
                  symbol={coin.symbol}
                  method={coin.method}
                  pairedAsset={coin.pairedAsset}
                  pairedSymbol={coin.pairedSymbol}
                  pairedDecimals={coin.pairedDecimals}
                />
              </div>

              <CoinClaims
                tokenAddress={address}
                symbol={coin.symbol}
                method={coin.method}
                pairedAsset={coin.pairedAsset}
                pairedSymbol={coin.pairedSymbol}
                pairedDecimals={coin.pairedDecimals}
              />
            </>
          )}
        </div>
      </main>
      <Footer />
      <LaunchModal />
    </LaunchModalProvider>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: "up" | "dn" }) {
  return (
    <div className="coin-stat">
      <span className="coin-stat-lbl">{label}</span>
      <span className={`coin-stat-val ${accent ?? ""}`}>{value}</span>
    </div>
  );
}
