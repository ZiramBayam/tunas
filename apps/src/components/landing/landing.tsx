"use client";

import Image from "next/image";
import Link from "next/link";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { configuredEnvironment, deploymentProfiles } from "@/lib/tunas/domain";
import { mountLandingMotion } from "./landing-motion";
import "./landing.css";

const percentage = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const weth = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });
const deploymentEnvironment = configuredEnvironment(process.env.NEXT_PUBLIC_TUNAS_DEPLOYMENT);
const alpha = deploymentEnvironment === "base-sepolia-alpha";
const demoLabel = deploymentEnvironment !== "local-fork"
  ? deploymentProfiles[deploymentEnvironment].label
  : "Local Ethereum fork demo";

export default function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [sold, setSold] = useState(10);
  const soldLabel = percentage.format(sold) + "%";
  const keptLabel = percentage.format(100 - sold) + "%";
  const paymentLabel = weth.format(sold * 0.995);
  const description = `${soldLabel} sold, ${paymentLabel} WETH estimated, ${keptLabel} kept`;

  useEffect(() => {
    if (root.current) return mountLandingMotion(root.current);
  }, []);

  return (
    <div className="tunas-landing" id="top" lang="en" ref={root} style={{ "--share": soldLabel } as CSSProperties}>
      <a className="skip" href="#landing-content">Skip to content</a>
      <header className="layout">
        <div className="nav">
          <a className="wordmark" href="#top" aria-label="Tunas home">TUNAS</a>
          <nav aria-label="Main">
            <a className="navlink" href="#payout">How payout works</a>
            <Link className="button" href={alpha ? "/app" : "/app/demo"}>{alpha ? "Open app" : "Explore demo"} <span className="arrow" aria-hidden="true">↗</span></Link>
          </nav>
        </div>
      </header>
      <main id="landing-content" tabIndex={-1}>
        <div className="layout experience">
          <section className="hero" aria-labelledby="headline">
            <h1 id="headline"><span>Cash out</span><strong>a portion.</strong></h1>
            <div className="opening-copy">
              <p className="lede">Sell part of your Lido withdrawal right for WETH. Keep your claim to the rest of the payout.</p>
              <a className="button hero-link" href="#split">Try a split <span className="arrow" aria-hidden="true">↓</span></a>
            </div>
          </section>
          <figure className="visual" aria-label="A paper receipt becomes two pieces showing the share sold and the share kept.">
            <div className="stage" aria-hidden="true">
              <Image src="/landing/receipt-scene.webp" alt="" preload width="1024" height="576" unoptimized />
              <div className="scene-register"></div>
              <div className="tiles"></div>
              <div className="receipt" data-edge={sold === 0 || sold === 100}><div className="piece sold"></div><div className="piece kept"></div><div className="seam"></div></div>
              <div className="stage-caption"><span>SHARE SOLD</span><span>SHARE KEPT</span></div>
            </div>
          </figure>
          <section className="simulator" id="split" aria-labelledby="split-title">
            <h2 className="heading" id="split-title">Try a split.</h2>
            <p className="intro">Move the tear to see what you’d receive now and how much of the withdrawal right you’d keep.</p>
            <div className="range-top"><label htmlFor="share">Share to sell</label><output id="share-number" htmlFor="share" aria-hidden="true">{soldLabel}</output></div>
            <input type="range" id="share" min={0} max={100} step={0.1} value={sold} onChange={(event) => setSold(event.currentTarget.valueAsNumber)} aria-valuetext={description} aria-describedby="scenario" />
            <div className="ticks" aria-hidden="true"><span>0%</span><span>100%</span></div>
            <dl className="numbers">
              <div><dt>Estimated payment</dt><dd><span data-payment>{paymentLabel}</span> <small>WETH</small></dd></div>
              <div><dt>Withdrawal right kept</dt><dd data-kept>{keptLabel}</dd></div>
            </dl>
            <p className="scenario-note" id="scenario">Example only. 100 units at 0.995 WETH per unit. No wallet required.</p>
          </section>
        </div>
        <section className="timeline" id="payout" aria-labelledby="payout-title">
          <div className="layout">
            <h2 className="heading" id="payout-title">From sale to payout.</h2>
            <p className="timeline-intro">Start with a pending Lido withdrawal. Here’s how the split above plays out.</p>
            <div className="chapters">
              <article className="chapter">
                <p className="chapter-time">When you accept a bid</p>
                <figure><Image src="/landing/receipt-sell.webp" alt="A small piece separates from the perforated receipt." width="1200" height="800" loading="lazy" unoptimized /></figure>
                <h3>Receive WETH.</h3>
                <p className="chapter-copy">You receive WETH for the share you transfer to the buyer.</p>
                <p className="chapter-result"><strong><span data-payment>{paymentLabel}</span> WETH</strong><span>estimated payment</span></p>
              </article>
              <article className="chapter">
                <p className="chapter-time">When Lido finalizes the withdrawal</p>
                <figure><Image src="/landing/receipt-claim.webp" alt="The retained receipt stands upright in a dark green holder." width="1200" height="800" loading="lazy" unoptimized /></figure>
                <h3>Claim your share.</h3>
                <p className="chapter-copy">You can claim the portion of Lido’s actual payout that you kept.</p>
                <p className="chapter-result"><strong data-kept>{keptLabel}</strong><span>of the withdrawal right kept</span></p>
              </article>
            </div>
          </div>
        </section>
        <section className="close" id="demo" aria-labelledby="demo-title">
          <div className="layout">
            <div className="close-main">
              <h2 className="heading" id="demo-title">Before you sell.</h2>
              <p className="lede">Check what the bid would pay and how much of the withdrawal right you’d keep.</p>
              <div className="example">
                <div className="example-body">
                  <p className="example-title">Example bid</p>
                  <dl>
                    <div><dt>Estimated payment</dt><dd><span data-payment>{paymentLabel}</span> <small>WETH</small></dd></div>
                    <div><dt>Withdrawal right kept</dt><dd data-kept>{keptLabel}</dd></div>
                  </dl>
                </div>
                <button className="ticket-action" id="open-review" type="button" onClick={() => dialog.current?.showModal()}>
                  Review bid <span className="arrow" aria-hidden="true">↗</span>
                </button>
              </div>
            </div>
            <footer>
              <a className="wordmark" href="#top" aria-label="Tunas home">TUNAS</a>
              <small>{demoLabel}</small>
              {alpha ? <Link className="text-link" href="/app/demo">Explore walkthrough ↗</Link>
                : <a className="text-link" href="#top">Back to top ↑</a>}
            </footer>
          </div>
        </section>
      </main>
      <dialog ref={dialog} id="review" aria-labelledby="review-title">
        <p className="eyebrow">Demo review</p>
        <h2 className="heading" id="review-title">Your example bid.</h2>
        <p>You’re selling <strong data-sold>{soldLabel}</strong> of a 100-unit withdrawal right at an example rate of 0.995 WETH per unit.</p>
        <dl className="numbers">
          <div><dt>Estimated payment</dt><dd><span data-payment>{paymentLabel}</span> <small>WETH</small></dd></div>
          <div><dt>Withdrawal right kept</dt><dd data-kept>{keptLabel}</dd></div>
        </dl>
        <form method="dialog">
          <button className="button">Close review</button>
          <Link className="button" href="/app/demo" onClick={() => dialog.current?.close()}>Follow the withdrawal ↗</Link>
        </form>
      </dialog>
    </div>
  );
}
