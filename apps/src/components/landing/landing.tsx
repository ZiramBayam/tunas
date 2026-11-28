import Image from "next/image";
import "./landing.css";

export default function Landing() {
  return (
    <div className="tunas-landing" id="top" lang="en">
      <a className="skip" href="#landing-content">Skip to content</a>
      <header className="layout">
        <div className="nav">
          <a className="wordmark" href="#top" aria-label="Tunas home">TUNAS</a>
        </div>
      </header>
      <main id="landing-content" tabIndex={-1}>
        <div className="layout experience">
          <section className="hero" aria-labelledby="headline">
            <h1 id="headline"><span>Cash out</span><strong>a portion.</strong></h1>
            <div className="opening-copy">
              <p className="lede">Sell part of your Lido withdrawal right for WETH. Keep your claim to the rest of the payout.</p>
            </div>
          </section>
          <figure className="visual" aria-label="A paper withdrawal receipt">
            <div className="stage" aria-hidden="true">
              <Image src="/landing/receipt-scene.webp" alt="" preload width="1024" height="576" unoptimized />
            </div>
          </figure>
        </div>
      </main>
    </div>
  );
}
