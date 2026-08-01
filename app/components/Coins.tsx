import Reveal from "./Reveal";
import CoinGrid from "./CoinGrid";

export default function Coins() {
  return (
    <section className="coins" id="coins">
      <div className="wrap">
        <Reveal className="sec-head">
          <div>
            <div className="eyebrow">Live pools</div>
            <h2>
              On <em>Pour.</em>
            </h2>
          </div>
        </Reveal>
        <Reveal className="coinlist-wrap">
          <CoinGrid />
        </Reveal>
      </div>
    </section>
  );
}
