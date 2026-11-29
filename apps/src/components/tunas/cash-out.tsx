"use client"

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ArrowUpRightIcon, ChevronDownIcon } from 'lucide-react'
import Link from 'next/link'
import { actionLabels, useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, PageIntro, TransactionStatus, Terms, fmt, percent, sourceLabel } from './shared'
import { bidIssue, nextSaleStep, parseAmount, rights, salePreview } from '@/lib/tunas/domain'
import type { Quote } from '@/lib/tunas/client'

const saleActionHelp = {
  approveNft: 'Give Tunas permission to wrap this withdrawal request.',
  wrap: 'Turn this withdrawal into units so you can sell a portion and keep the rest.',
  approveReceipt: 'Allow only the amount you entered to be used in the sale.',
  approvePermit: 'Give the swap router permission to sell this amount.',
  quote: 'See the minimum WETH you’ll receive before you sign.',
  sell: 'Check the quote before submitting your sale.',
}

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
  const kept = preview?.retained ?? (t.account && s ? owned : null)
  const retained = s && kept !== null ? rights(kept, s.nominal, s.supply, s.wrapperWeth, false).originalBps : null
  const remainingTransactions = s && step && units !== null ? Number(!s.wrapped && !s.nftApproved) + Number(!s.wrapped)
    + Number(s.receiptAllowance < units) + Number(s.permitAmount < units || s.permitExpiry <= s.now) + 1 : null
  const wrongNetwork = t.account && t.network !== t.profile.chainId
  const actionLabel = t.tx.phase === 'awaiting_wallet' ? 'Confirm in your wallet…' : t.busy ? 'Processing…' : !t.account ? 'Connect wallet' : wrongNetwork ? 'Switch to ' + t.profile.switchLabel
    : step === 'sell' ? 'Review quote' : step ? actionLabels[step] : !input && !issue ? 'Enter an amount' : 'Sale unavailable'
  const actionHelp = t.account && !wrongNetwork && step ? saleActionHelp[step] : null
  const estimatedOutput = quoteValid ? quote!.output : preview?.output
  const quoteExpired = !quoteValid || Boolean(issue)
  const unavailable = !t.snapshot && !t.loading && Boolean(t.error)
  const setAmount = (value: string) => { setInput(value); setQuote(null); setReviewOpen(false) }
  async function act() {
    if (!t.account) { await t.connect(); return }
    if (wrongNetwork) { await t.switchNetwork(); return }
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

  return <div className="tunas-frame tunas-page tunas-sell-page">
    <PageIntro title="Sell withdrawal rights.">Get WETH now and keep your claim to the rest.</PageIntro>
    <EnvironmentStatus />
    {!unavailable && <section className="tunas-panel tunas-sale-card" aria-label="Sell withdrawal rights">
      <div className="tunas-request-picker">
        <span className="tunas-request-state">Withdrawal request</span>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="tunas-request-title">{s ? 'Request #' + s.requestId : 'Unavailable'}</span>
          {s && <span className="tunas-request-state">{sourceLabel(s)}</span>}
        </div>
        {s && <span className="text-sm text-muted-foreground">{fmt(s.nominal)} units</span>}
        <ChevronDownIcon className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2" aria-hidden />
        <select aria-label="Request" value={s?.requestId || ''} disabled={!t.snapshot || t.busy} onChange={event => { setSelected(event.target.value); setAmount('') }}>
          {!t.snapshot && <option value="">Unavailable</option>}
          {t.snapshot?.requests.map(item => <option key={item.requestId} value={item.requestId}>#{item.requestId} · {item.scene === 'pending' ? 'Pending' : item.scene === 'finalized' ? 'Finalized' : 'Historical'}</option>)}
        </select>
      </div>
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2"><label htmlFor="sale-units" className="text-sm font-semibold">Receipt units to sell</label><Button variant="ghost" size="sm" disabled={!s || t.busy || maximum <= 0n} onClick={() => setAmount(fmt(maximum, 18))}>Max</Button></div>
        <div className="tunas-amount-row">
          <Input ref={amountField} id="sale-units" className="bg-transparent! px-4 text-[32px]! font-medium tabular-nums" inputMode="decimal" placeholder="0" value={input} onChange={event => setAmount(event.target.value)} disabled={!s || t.busy} aria-invalid={Boolean(inputError)} aria-describedby="sale-help" />
          <span className="mr-4 text-sm text-muted-foreground">units</span>
        </div>
        <p id="sale-help" className={'text-sm ' + (inputError ? 'text-destructive' : 'text-muted-foreground')}>{inputError || (s ? s.wrapped && !t.account ? 'Connect your wallet to check your receipt balance.' : 'Maximum ' + fmt(maximum) + ' units.' : 'Withdrawal data is unavailable.')}</p>
      </div>
      <Terms rows={[
        [quoteValid ? 'Minimum you receive' : 'Estimated payment', !issue && estimatedOutput !== undefined ? <><strong data-testid="weth-output">{fmt(estimatedOutput, 18)}</strong> WETH</> : <span data-testid="weth-output">—</span>],
        [preview ? 'You keep' : 'Your share', retained === null || kept === null ? <span data-testid="retained-rights">—</span> : <><strong data-testid="retained-rights">{percent(retained)}</strong> · {fmt(kept, 18)} units</>],
      ]} />
      {issue && <p className="text-sm text-muted-foreground" role="status">{issue} {(s?.finalized || s?.settled) && <Link className="ml-2 underline" href="/app/claims">View claims</Link>}</p>}
      {t.account && s && !s.wrapped && !s.owner && <p className="text-sm text-muted-foreground">This request is held by a different wallet.</p>}
      <section className="tunas-sale-action" aria-label="Sale action">
        <Button ref={reviewAction} className="tunas-first-action" disabled={t.account ? (wrongNetwork ? t.busy : blocked || !step) : t.connecting} onClick={act}>
          {actionLabel}<ArrowUpRightIcon aria-hidden />
        </Button>
        {actionHelp && <p className="text-sm text-muted-foreground" aria-live="polite">
          {actionHelp} {remainingTransactions === 1 ? 'One wallet confirmation left.' : remainingTransactions !== null ? `${remainingTransactions} wallet confirmations left.` : ''}
        </p>}
        <TransactionStatus />
      </section>
      <details className="tunas-disclosure text-sm">
        <summary>Bid details <ChevronDownIcon className="size-4" aria-hidden /></summary>
        <Terms rows={[
          ['Bid price', s ? fmt(s.price) + ' WETH per unit' : '—'],
          ['Bid capacity', s ? fmt(s.remaining) + ' units' : '—'],
          ['Bid expiry', s && s.until > 0n ? new Date(Number(s.until) * 1000).toLocaleString('en-GB') : 'No active bid'],
          ['Gas estimate', quoteValid ? quote!.gas.toString() + ' gas' : 'Available after quote'],
        ]} />
      </details>
    </section>}
    {unavailable && <TransactionStatus />}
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
