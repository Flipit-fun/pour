import Reveal from "./Reveal";

export default function HookSection() {
  return (
    <section className="hookline" id="hook">
      <div className="wrap">
        <Reveal className="sheet">
          <div>
            <h2>
              One hook, <em>every trade.</em>
            </h2>
            <p>
              Each launch deploys a Uniswap v4 pool with a custom hook attached
              — it handles pricing, fees, and creator splits directly in the
              pool, so the token trades on real liquidity from the first block.
            </p>
          </div>
          <div className="diagram">
            <div className="hd-step">
              <b>Fund</b>Choose ETH or an RWA
            </div>
            <div className="hd-arrow">→</div>
            <div className="hd-step">
              <b>Deploy</b>v4 pool + hook
            </div>
            <div className="hd-arrow">→</div>
            <div className="hd-step">
              <b>Trade</b>Live, no migration
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
