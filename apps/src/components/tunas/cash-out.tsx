"use client"

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { ArrowUpRightIcon, ChevronDownIcon } from 'lucide-react'
import Link from 'next/link'
import { actionLabels, useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, PageIntro, TransactionStatus, Terms, fmt, percent, sourceLabel } from './shared'
import { bidIssue, nextSaleStep, parseAmount, rights, salePreview, UNIT } from '@/lib/tunas/domain'
import type { Quote } from '@/lib/tunas/client'

export function CashOut() {
  const t = useTunas()
  const [selected, setSelected] = useState('')
  const [input, setInput] = useState('')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const amountField = useRef<HTMLInputElement>(null)
  const reviewAction = useRef<HTMLButtonElement>(null)
  const reviewTitle = useRef<HTMLHeadingElement>(null)
  const editRequested = useRef(false)
  useEffect(() => { setQuote(null); setInput(''); setReviewOpen(false) }, [t.draftVersion])
  useEffect(() => { if (t.tx.phase === 'complete' && t.tx.action === 'sell') setInput('') }, [t.tx.phase, t.tx.action])
  const s = t.snapshot?.requests.find(item => item.requestId === selected) || t.snapshot?.requests.find(item => item.scene === 'pending')
  const units = parseAmount(input)
  let inputError = '', preview: ReturnType<typeof salePreview> | null = null
  if (s && input) {
    try {
      if (units === null) throw new Error('Enter a decimal amount with up to 18 decimal places.')
      preview = salePreview(s, units)
    } catch (reason) { inputError = (reason as Error).message }
  }
  const issue = s ? bidIssue(s) : null
  const quoteValid = Boolean(quote && s && units !== null && quote.deploymentId === t.deployment?.manifest.deploymentId &&
    quote.units === units && quote.price === s.price && quote.until === s.until && quote.receipt.toLowerCase() === s.receipt.toLowerCase())
  const step = s && units !== null ? nextSaleStep(s, units, quoteValid) : null
  const blocked = t.busy || t.loading || !t.snapshot || t.network !== t.profile.chainId || t.tx.phase === 'unknown_or_timeout'
  const owned = s ? (s.wrapped && !s.closed ? s.balance : s.owner && !s.claimed ? s.rawNominal : 0n) : 0n
  const maximum = s ? (s.remaining < (s.wrapped ? s.balance : s.nominal) ? s.remaining : s.wrapped ? s.balance : s.nominal) : 0n
  const retained = preview && s ? rights(preview.retained, s.nominal, s.supply, s.wrapperWeth, false).originalBps : null
  const expiry = s && s.until > s.now ? s.until - s.now : 0n
  const remainingTransactions = s && step && units !== null ? Number(!s.wrapped && !s.nftApproved) + Number(!s.wrapped)
    + Number(s.receiptAllowance < units) + Number(s.permitAmount < units || s.permitExpiry <= s.now) + 1 : null
  const estimatedOutput = quoteValid ? quote!.output : preview?.output
  const quoteExpired = !quoteValid || Boolean(issue)
  const unavailable = !t.snapshot && !t.loading && Boolean(t.error)
  const setAmount = (value: string) => { setInput(value); setQuote(null); setReviewOpen(false) }
  async function act() {
    if (!t.account) { await t.connect(); return }
    if (!s || units === null || !step) return
    if (step === 'quote') {
      const result = await t.getQuote(s.requestId, units)
      setQuote(result)
      setReviewOpen(Boolean(result))
      return
    }
    if (step === 'sell') { setReviewOpen(true); return }
    await t.execute(step, s.requestId, units)
  }
  function confirmSale() {
    if (!s || !quote || units === null || blocked || quoteExpired || step !== 'sell') return
    setReviewOpen(false)
    setQuote(null)
    void t.execute('sell', s.requestId, units, quote)
  }

  return <div className="tunas-frame tunas-page">
    <PageIntro title="Sell withdrawal rights.">Sell part of a {t.profile.explorer ? 'mock Lido' : 'Lido'} withdrawal for WETH and keep your claim to the rest.</PageIntro>
    <EnvironmentStatus />
    {!unavailable && <div className="tunas-sale-grid">
      <section className="tunas-sale-form" aria-labelledby="sale-amount-heading">
        <div className="grid gap-3">
          <h2 className="tunas-section-title" id="sale-amount-heading">Choose a withdrawal</h2>
          <div className="tunas-request-picker">
            <span className="tunas-request-state">Withdrawal request</span>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="tunas-request-title">{s ? 'Request #' + s.requestId : 'Unavailable'}</span>
              {s && <span className="tunas-request-state">{sourceLabel(s)}</span>}
            </div>
            {s && <div className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
              <span>{fmt(s.nominal) + ' units'}</span>
              {t.account && <span>{fmt(owned)} units in your wallet</span>}
            </div>}
            <ChevronDownIcon className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2" aria-hidden />
            <select aria-label="Request" value={s?.requestId || ''} disabled={!t.snapshot || t.busy} onChange={event => { setSelected(event.target.value); setAmount('') }}>
              {!t.snapshot && <option value="">Unavailable</option>}
              {t.snapshot?.requests.map(item => <option key={item.requestId} value={item.requestId}>#{item.requestId} · {item.scene === 'pending' ? 'Pending' : item.scene === 'finalized' ? 'Finalized' : 'Historical'}</option>)}
            </select>
          </div>
        </div>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2"><label htmlFor="sale-units" className="text-sm font-semibold">Receipt units to sell</label><Button variant="ghost" size="sm" disabled={!s || t.busy || maximum <= 0n} onClick={() => setAmount(fmt(maximum, 18))}>Max</Button></div>
          <div className="tunas-amount-row">
            <Input ref={amountField} id="sale-units" className="bg-transparent! px-4 text-[32px]! font-medium tabular-nums" inputMode="decimal" placeholder="0" value={input} onChange={event => setAmount(event.target.value)} disabled={!s || t.busy} aria-invalid={Boolean(inputError)} aria-describedby="sale-help" />
            <span className="mr-4 text-sm text-muted-foreground">units</span>
          </div>
          <p id="sale-help" className={'text-sm ' + (inputError ? 'text-destructive' : 'text-muted-foreground')}>{inputError || (s ? s.wrapped && !t.account ? 'Connect your wallet to check your receipt balance.' : 'Maximum ' + fmt(maximum) + ' units.' : 'Withdrawal data is unavailable.')}</p>
        </div>
        <div className="grid gap-2">
          <label htmlFor="sale-slider" className="text-sm text-muted-foreground">{preview ? percent(preview.soldBps) + ' of the original withdrawal' : 'Share of the original withdrawal'}</label>
          <input id="sale-slider" aria-label="Share of the original withdrawal" type="range" className="tunas-slider w-full" aria-valuetext={preview ? percent(preview.soldBps) : '0%'} style={{ '--sold-percent': (preview ? Number(preview.soldBps) / 100 : 0) + '%' } as React.CSSProperties} min="0" max="10000" step="1" value={preview ? Number(preview.soldBps) : 0} disabled={!s || t.busy} onChange={event => s && setAmount(fmt(s.nominal * BigInt(event.target.value) / 10000n, 18))} />
          <div className="flex justify-between text-xs text-muted-foreground"><span>0%</span><span>100%</span></div>
          <div className="mt-2 grid grid-cols-4 gap-2">{[10, 25, 50, 75].map(value => <Button className="tunas-preset min-h-10" aria-pressed={preview?.soldBps === BigInt(value * 100)} variant="outline" key={value} disabled={!s || t.busy} onClick={() => s && setAmount(fmt(s.nominal * BigInt(value) / 100n, 18))}>{value}%</Button>)}</div>
        </div>
        <div>
          <div className="tunas-allocation">
            <div className="tunas-allocation-values">
              <span>Sold <strong>{preview ? percent(preview.soldBps) : '—'}</strong></span>
              <span>Kept <strong data-testid="retained-rights">{retained === null ? '—' : percent(retained)}</strong></span>
            </div>
            <Progress value={preview ? Number(preview.soldBps) / 100 : 0} aria-label="You sell" />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">{preview ? fmt(preview.retained) + ' units follow the actual payout.' : 'Your remaining share follows the queue’s actual payout.'}</p>
        </div>
        {issue && <div className="tunas-panel p-4 text-sm" role="status">{issue} {(s?.finalized || s?.settled) && <Link className="ml-2 underline" href="/app/claims">View claims</Link>}</div>}
        {t.account && s && !s.wrapped && !s.owner && <p className="text-sm text-muted-foreground">This request is held by a different wallet.</p>}
      </section>
      <section className="tunas-paper-ticket tunas-estimate" aria-labelledby="sale-result-heading">
        <h2 id="sale-result-heading" className="font-semibold">Estimated payment</h2>
        <DisplayAmount testId="weth-output" value={!issue && estimatedOutput !== undefined ? fmt(estimatedOutput) : '—'} unit="WETH" />
        <p className="text-sm text-muted-foreground">{quoteValid ? 'Simulated sale quote' : 'Indicative amount. Get a quote for the exact minimum.'}</p>
        {!issue && estimatedOutput !== undefined && <details className="text-sm"><summary className="min-h-10 cursor-pointer content-center text-muted-foreground">View full precision</summary><p className="break-all">{fmt(estimatedOutput, 18)} WETH</p></details>}
        <div className="border-y border-border py-2">
          <Terms rows={[
            ['Bid price', s ? fmt(s.price) + ' WETH' : '—'],
            ['Bid capacity', s ? fmt(s.remaining) + ' units' : '—'],
            ['Minimum received', quoteValid ? fmt(quote!.output, 18) + ' WETH' : 'Available after quote'],
          ]} />
        </div>
        <Button ref={reviewAction} className="tunas-first-action" disabled={t.account ? blocked || !step : t.connecting} onClick={act}>
          {t.busy ? 'Processing…' : !t.account ? 'Connect wallet' : step === 'sell' ? 'Review quote' : step ? actionLabels[step] : 'Sale unavailable'}
          <ArrowUpRightIcon aria-hidden />
        </Button>
        <p className="text-sm text-muted-foreground">{t.account && remainingTransactions !== null ? remainingTransactions + ' wallet steps remaining. ' : ''}You’ll review the quote before signing a sale.</p>
        <details className="tunas-disclosure text-sm">
          <summary>Gas and bid details <ChevronDownIcon className="size-4" aria-hidden /></summary>
          <Terms rows={[
            ['Discount to face value', preview && s ? fmt(preview.discount, 18) + ' WETH / ' + percent((UNIT - s.price) * 10000n / UNIT) : '—'],
            ['Gas estimate from quote', quoteValid ? quote!.gas.toString() + ' gas' : 'Unavailable'],
            ['Bid expiry', s && s.until > 0n ? new Date(Number(s.until) * 1000).toLocaleString('en-GB') : 'No active bid'],
            ['Time left on bid', s ? expiry.toString() + ' seconds (chain time)' : '—'],
          ]} />
        </details>
      </section>
    </div>}
    <TransactionStatus />
    <Dialog open={reviewOpen && Boolean(quote)} onOpenChange={setReviewOpen}>
      {quote && <DialogContent className="tunas-review-dialog" initialFocus={reviewTitle} finalFocus={() => {
        const target = editRequested.current ? amountField.current : reviewAction.current
        editRequested.current = false
        return target
      }}>
        <DialogHeader>
          <DialogTitle ref={reviewTitle} tabIndex={-1}>{quoteExpired ? 'Quote expired' : 'Review your sale.'}</DialogTitle>
          <DialogDescription>{quoteExpired ? 'Refresh the bid to check whether a new quote is available.' : 'Check the minimum payment before you sign.'}</DialogDescription>
        </DialogHeader>
        {quoteExpired ? <Button className="min-h-12" onClick={() => { setReviewOpen(false); setQuote(null); void t.refresh() }}>Refresh bid</Button> : <>
          <div className="tunas-review-rows"><Terms rows={[
            ['Withdrawal', 'Request #' + s?.requestId],
            ['You sell', fmt(quote.units, 18) + ' units'],
            ['You keep', retained === null ? '—' : percent(retained) + ' of the original right'],
          ]} /></div>
          <div>
            <p className="mb-2 font-semibold">Minimum you receive</p>
            <DisplayAmount value={fmt(quote.output, 18)} unit="WETH" />
            <p className="mt-3 text-sm text-muted-foreground">Quote valid while this bid and its terms are active.</p>
          </div>
          <div className="tunas-review-tear grid gap-3">
            <p className="text-sm text-muted-foreground">Network fee is shown in your wallet.</p>
            <Button className="min-h-13 justify-between" disabled={blocked || step !== 'sell'} onClick={confirmSale}>{actionLabels.sell}<ArrowUpRightIcon aria-hidden /></Button>
            <Button className="w-fit" variant="secondary" onClick={() => { editRequested.current = true; setReviewOpen(false) }}>Edit amount</Button>
          </div>
        </>}
      </DialogContent>}
    </Dialog>
  </div>
}
