"use client";

import { useLaunchModal } from "./LaunchModalContext";

export default function Hero() {
  const { open } = useLaunchModal();

  return (
    <section className="hero">
      <div className="wrap">
        <div className="eyebrow">Robinhood Chain · Uniswap v4 Hooks</div>
        <h1>
          Launch straight
          <br />
          into the <em>hook.</em>
        </h1>
        <p className="lede">
          Every token on Pour launches with its own Uniswap v4 hook — priced
          and tradable in the same pool from block one. No bonding curve, no
          migration.
        </p>
        <div className="hero-ctas">
          <a
            href="#"
            className="btn btn-primary"
            onClick={(e) => {
              e.preventDefault();
              open();
            }}
          >
            Launch a token
          </a>
          <a href="#coins" className="btn btn-ghost">
            View coins
          </a>
        </div>
        <div className="hero-chips">
          <span className="chip">
            <b>0</b> migration steps
          </span>
          <span className="chip">
            hook-priced <b>from block one</b>
          </span>
          <span className="chip">
            settled on <b>Robinhood Chain</b>
          </span>
        </div>
      </div>
    </section>
  );
}
