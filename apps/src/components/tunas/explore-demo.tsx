"use client"

import { useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRightIcon, ArrowUpRightIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatAmount, parseAmount, UNIT } from '@/lib/tunas/domain'
import './walkthrough.css'

const nominal = 2000000000000000n
const capacity = 1000000000000000n
const rate = 995000000000000000n
const payout = 1900000000000000n
const exampleAmount = '0.0004'
const inputIncrement = 1000000000000n
const saleHash = '0x2ac89ea895a3e860126e6d013379c6cdce8e248cb8082741a2e741a6fc5cda35'
const redemptionHash = '0x37af03d092d7a13b17f54eb5457d47a14627d43bfd0136e16825b5e976cb20e5'
const explorer = 'https://sepolia.basescan.org/tx/'
const amount = (value: bigint) => formatAmount(value, 12)
const weth = (value: bigint) => amount(value) + ' WETH'
const units = (value: bigint) => amount(value) + ' units'

export function ExploreDemo() {
  const [step, setStep] = useState(0)
  const [input, setInput] = useState(exampleAmount)
  const heading = useRef<HTMLHeadingElement>(null)
  const parsed = parseAmount(input)
  const issue = input.trim() === '' ? 'Enter the share you want to sell.'
    : parsed === null || parsed <= 0n || parsed % inputIncrement !== 0n ? 'Enter a positive amount with up to six decimals.'
      : parsed > capacity ? 'Remaining bid capacity is 0.001 units.' : ''
  const saleUnits = issue || parsed === null ? 0n : parsed
  const payment = saleUnits * rate / UNIT
  const retained = nominal - saleUnits
  const retainedShare = Number(retained * 10000n / nominal) / 100
  const retainedPercent = new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(retainedShare)
  const sellerPayout = payout * retained / nominal
  const reservePayout = payout - sellerPayout
  const remaining = step >= 2 ? capacity - saleUnits : capacity
  const committed = step < 3 ? remaining * rate / UNIT : 0n
  const steps = [
    { label: 'Fund bid', title: 'Curator funds the bid', value: weth(committed), note: 'The withdrawal is pending. The curator locks WETH for this request before the seller moves their withdrawal NFT.', next: 'Review sale' },
    { label: 'Review sale', title: 'Choose how much to sell', value: issue ? '—' : weth(payment), note: 'Estimated payment at 0.995 WETH per unit.', next: 'Show sale result' },
    { label: 'Sale result', title: `The seller keeps ${retainedPercent}%`, value: weth(payment), note: 'The reserve pays in WETH. Uniswap v4 executes the sale against the funded bid.', next: 'See finalization' },
    { label: 'Claim payout', title: 'The same request finalizes', value: weth(payout), note: 'The mock queue pays the receipt contract. Each holder can redeem their share of the amount actually received.', next: 'Show redemption' },
    { label: 'Redeem', title: 'The seller redeems their share', value: weth(sellerPayout), note: `Payout from the ${retainedPercent}% of the withdrawal that the seller kept.`, next: 'Replay walkthrough' },
  ]
  const scene = steps[step]
  const stats = step < 2
    ? [['Withdrawal size', units(nominal)], ['Bid capacity', units(capacity)], ['Bid rate', '0.995 WETH / unit'], ['Expiry', '24 hours in this example']]
    : step === 2
      ? [['Bid capacity left', units(remaining)], ['WETH still committed', weth(committed)], ['Receipt units kept', units(retained)], ['Receipt units held by reserve', units(saleUnits)]]
      : [['Seller payout', weth(sellerPayout)], ['Reserve recovery', weth(reservePayout)], ['Reserve spread before gas', weth(reservePayout - payment)]]
  function advance(next: number) {
    setStep(next)
    heading.current?.focus()
  }
  function nextStep() {
    if (step === steps.length - 1) {
      setInput(exampleAmount)
      advance(0)
    } else advance(step + 1)
  }
  return <div className="tunas-frame tunas-walkthrough">
    <header className="walkthrough-intro">
      <h1 className="tunas-page-title">Follow a withdrawal</h1>
      <p>See the bid, sale, and final payout without a wallet.</p>
    </header>
    <ol className="walkthrough-steps" aria-label="Walkthrough progress">
      {steps.map(({ label }, index) => <li key={label} aria-current={step === index ? 'step' : undefined}>{label}</li>)}
    </ol>
    <p className="walkthrough-mobile-step">Step {step + 1} of {steps.length} · {scene.label}</p>
    <div className="walkthrough-grid">
      <section className="walkthrough-receipt" aria-labelledby="walkthrough-scene">
        <p className="walkthrough-source">Request #1 · Worked example</p>
        <h2 id="walkthrough-scene" ref={heading} tabIndex={-1}>{scene.title}</h2>
        <p className="walkthrough-amount">{scene.value}</p>
        <p className="walkthrough-note">{scene.note}</p>
        {step === 1 && <div className="walkthrough-input">
          <label htmlFor="walkthrough-units">Amount to sell</label>
          <div className="walkthrough-input-row">
            <Input id="walkthrough-units" inputMode="decimal" autoComplete="off" maxLength={24} value={input} aria-invalid={Boolean(issue)} aria-describedby={issue ? 'walkthrough-issue' : 'walkthrough-retained'} onChange={event => setInput(event.target.value)} />
            <Button variant="outline" onClick={() => setInput(amount(capacity))}>Use max</Button>
          </div>
          {issue ? <p id="walkthrough-issue" role="alert">{issue}</p> : <p id="walkthrough-retained">You would keep {retainedPercent}% · {units(retained)}.</p>}
        </div>}
        {step === 4 && <p className="walkthrough-total"><strong>{weth(payment + sellerPayout)}</strong> received in total, before gas.</p>}
        <div className="walkthrough-actions">
          <Button disabled={step === 1 && Boolean(issue)} onClick={nextStep}>{scene.next}<ArrowRightIcon aria-hidden /></Button>
          {step > 0 && <Button variant="ghost" onClick={() => advance(step - 1)}>Back</Button>}
        </div>
      </section>
      <section className="walkthrough-state" aria-labelledby="walkthrough-state">
        <h2 id="walkthrough-state">Request #1 at this step</h2>
        <dl>{stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {step >= 3 && <p>Once the request finalizes, the reserve can release the unused bid and redeem its share of the payout.</p>}
        {step === 2 && <>
          <div className="walkthrough-split" aria-hidden><span style={{ width: retainedShare + '%' }} /></div>
          <p>The hook enforces the bid’s funded price, remaining capacity, and expiry on the Uniswap v4 swap.</p>
        </>}
      </section>
    </div>
    <section className="walkthrough-proof" aria-labelledby="walkthrough-proof">
      <div>
        <h2 id="walkthrough-proof">Recorded Base Sepolia transactions</h2>
        <p>The public sale used the default amount of 0.0004 units. We rehearsed settlement of that same request on Anvil. The public redemption below came from request #2.</p>
      </div>
      <div className="walkthrough-proof-links">
        <a href={explorer + saleHash} target="_blank" rel="noreferrer">View request #1 sale <ArrowUpRightIcon aria-hidden /></a>
        <a href={explorer + redemptionHash} target="_blank" rel="noreferrer">View request #2 redemption <ArrowUpRightIcon aria-hidden /></a>
      </div>
    </section>
    <Link className="walkthrough-app-link" href="/app">Back to Sell rights <ArrowRightIcon aria-hidden /></Link>
  </div>
}
