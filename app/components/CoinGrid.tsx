"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { swatchFor, type Coin } from "@/lib/coins";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; coins: Coin[] }
  | { status: "empty" }
  | { status: "error" };

type Sort = "newest" | "mcap";

export default function CoinGrid() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [sort, setSort] = useState<Sort>("newest");

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    (async () => {
      try {
        const res = await fetch(`/api/coins?sort=${sort}`, { cache: "no-store" });
        if (!res.ok) throw new Error("bad response");
        const data = (await res.json()) as { coins: Coin[] };
        if (cancelled) return;
        setState(
          data.coins.length === 0 ? { status: "empty" } : { status: "ready", coins: data.coins }
        );
      } catch {
        if (!cancelled) setState({ status: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sort]);

  const toolbar = (
    <div className="coin-toolbar">
      <div className="coin-sort" role="tablist" aria-label="Sort coins">
        <button
          className={sort === "newest" ? "on" : ""}
          onClick={() => setSort("newest")}
          role="tab"
          aria-selected={sort === "newest"}
        >
          Newest
        </button>
        <button
          className={sort === "mcap" ? "on" : ""}
          onClick={() => setSort("mcap")}
          role="tab"
          aria-selected={sort === "mcap"}
        >
          Market cap
        </button>
      </div>
    </div>
  );

  if (state.status === "loading") {
    return (
      <>
        {toolbar}
        <div className="coinlist" aria-busy="true">
          {Array.from({ length: 8 }).map((_, i) => (
            <div className="coin-cube coin-skeleton" key={i} aria-hidden="true" />
          ))}
        </div>
      </>
    );
  }

  if (state.status === "empty") {
    return (
      <div className="coin-empty">
        <p>No coins have launched yet.</p>
        <span>Be the first — hit Launch and go live in one transaction.</span>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="coin-empty">
        <p>Couldn&apos;t load coins. Try again shortly.</p>
      </div>
    );
  }

  return (
    <>
      {toolbar}
      <div className="coinlist">
        {state.coins.map((coin, i) => (
          <Link className="coin-cube" href={`/coin/${coin.address}`} key={coin.address}>
            <div className="coin-top">
              {coin.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="coin-logo coin-logo-img" src={coin.image} alt={coin.name} />
              ) : (
                <span className="coin-logo" style={{ background: swatchFor(i) }}>
                  {coin.name[0]}
                </span>
              )}
              <span className="coin-name">
                <span className="nm">{coin.name}</span>
                <span className="tk">${coin.symbol}</span>
              </span>
            </div>
            <div className="coin-stats">
              <span className="coin-mcap">
                <span className="lbl">Market cap</span>
                <span className="val">{coin.marketCap}</span>
              </span>
              {coin.change && (
                <span className={`coin-chg ${coin.up ? "up" : "dn"}`}>{coin.change}</span>
              )}
            </div>
            <span className="method">{coin.method}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
