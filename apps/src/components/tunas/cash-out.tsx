"use client"

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ChevronDownIcon } from 'lucide-react'
import Link from 'next/link'
import { actionLabels, useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, Terms, TransactionStatus, fmt, percent, sourceLabel, transactionProgressTitle } from './shared'
import { bidEstimate, bidIssue, nextSaleStep, parseAmount, rights, salePreview } from '@/lib/tunas/domain'
import { isAlpha, type Quote, type RequestState } from '@/lib/tunas/client'

const saleActionHelp = {
  approveNft: 'Give Tunas permission to wrap this withdrawal.',
  wrap: 'Wrapping lets you sell part of this withdrawal.',
  approveReceipt: 'Approve only the units you entered for trading.',
  approvePermit: 'This gives permission only. You’ll review and confirm the sale next.',
  quote: 'Check the minimum WETH you’ll receive.',
  sell: 'Review the quote before confirming in your wallet.',
}
const statusHeadings: Record<string, string> = {
  unknown_or_timeout: 'Checking sale status', wallet_rejected: 'Wallet request declined',
  insufficient_gas: 'More ETH needed', quote_expired: 'Quote expired',
  reverted: 'Transaction failed', replaced: 'Transaction replaced', cancelled: 'Transaction cancelled',
}
function ownedUnits(s: RequestState) {
  return s.wrapped && !s.closed ? s.balance : s.owner && !s.claimed ? s.rawNominal : 0n
}

function useAmountDraft(deployment: string | undefined, request: string | undefined, account: string | undefined) {
  const scope = deployment && request ? 'tunas:amount:' + deployment + ':' + request : undefined
  const guest = scope && scope + ':guest'
  const key = scope && scope + ':' + (account?.toLowerCase() ?? 'guest')
  const [draft, setDraft] = useState<{ key?: string; value: string }>({ value: '' })
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!key) return
    const oldKey = previous.current
    previous.current = key
    let value = ''
    try {
      value = sessionStorage.getItem(key) ?? (oldKey === guest && guest ? sessionStorage.getItem(guest) : null) ?? ''
      if (value.length > 100) value = ''
      if (value && key !== guest && oldKey === guest) sessionStorage.setItem(key, value)
    } catch { /* Amount entry still works when storage is unavailable. */ }
    let current = true
    queueMicrotask(() => { if (current) setDraft({ key, value }) })
    return () => { current = false }
  }, [key, guest])
  const setAmount = useCallback((value: string) => {
    setDraft({ key, value })
    if (!key) return
    try {
      if (value) sessionStorage.setItem(key, value)
      else sessionStorage.removeItem(key)
    } catch { /* Keep the amount for this view. */ }
  }, [key])
  return [draft.key === key ? draft.value : '', setAmount] as const
}

export function CashOut() {
  const t = useTunas()
  const [selected, setSelected] = useState('')
  const [quote, setQuote] = useState<Quote | null>(null)
  const [previousOutput, setPreviousOutput] = useState<bigint | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [dismissedHash, setDismissedHash] = useState('')
  const amountField = useRef<HTMLInputElement>(null)
  const reviewAction = useRef<HTMLButtonElement>(null)
  const reviewTitle = useRef<HTMLHeadingElement>(null)
  const editRequested = useRef(false)
  const requested = isAlpha ? t.snapshot?.alpha?.assigned?.requestId : selected
  const s = t.snapshot?.requests.find(item => item.requestId === requested) ?? (isAlpha ? undefined : t.snapshot?.requests.find(item => item.scene === 'pending'))
  const requestId = s?.requestId ?? (selected || t.deployment?.manifest.receipts.find(item => item.scene === 'pending')?.requestId)
  const [input, persistAmount] = useAmountDraft(t.deployment?.manifest.deploymentId, requestId, t.account)
  const confirmed = t.tx.sale && t.tx.hash !== dismissedHash ? t.tx.sale : null
  const clearedHash = useRef<string | undefined>(undefined)
  useEffect(() => { setQuote(null); setPreviousOutput(null); setReviewOpen(false) }, [t.draftVersion, requestId])
  useEffect(() => {
    if (!confirmed || !t.tx.hash || t.tx.requestId !== requestId || clearedHash.current === t.tx.hash) return
    clearedHash.current = t.tx.hash
    persistAmount('')
    setQuote(null)
    setPreviousOutput(null)
  }, [confirmed, t.tx.hash, t.tx.requestId, requestId, persistAmount])

  const units = parseAmount(input)
  const owned = s ? ownedUnits(s) : 0n
  const issue = s ? bidIssue(s) : null
  let inputError = ''
  let preview: ReturnType<typeof salePreview> | null = null
  let indicative: bigint | undefined
  if (s && input && !issue) {
    try {
      if (units === null) throw new Error('Enter a decimal amount with up to 18 decimal places.')
      if (t.account) preview = salePreview(s, units)
      else indicative = bidEstimate(s, units)
    } catch (reason) { inputError = (reason as Error).message }
  }
  const quoteValid = Boolean(quote && s && units !== null && quote.deploymentId === t.deployment?.manifest.deploymentId &&
    quote.units === units && quote.price === s.price && quote.until === s.until && quote.receipt.toLowerCase() === s.receipt.toLowerCase())
  const step = s && units !== null && owned > 0n ? nextSaleStep(s, units, quoteValid) : null
  const wrongNetwork = Boolean(t.account && t.network !== t.profile.chainId)
  const phase = !t.tx.requestId || t.tx.requestId === requestId ? t.tx.phase : 'idle'
  const unresolved = t.tx.phase === 'unknown_or_timeout'
  const showsProgress = Boolean(transactionProgressTitle(t.tx.phase, t.busy))
  const blocked = t.busy || t.loading || !t.snapshot || wrongNetwork || unresolved
  const noDemoRights = !isAlpha && t.profile.explorer && t.account && t.snapshot && !wrongNetwork && !unresolved && !t.busy && !confirmed &&
    !t.snapshot.requests.some(item => !item.finalized && !item.claimed && ownedUnits(item) > 0n)
  const balance = t.account ? owned : s?.nominal ?? 0n
  const maximum = s ? (s.remaining < balance ? s.remaining : balance) : 0n
  const kept = t.account && s ? preview?.retained ?? owned : null
  const retained = s && kept !== null ? rights(kept, s.nominal, s.supply, s.wrapperWeth, false).originalBps : null
  const walletSteps = s && step && units !== null ? Number(!s.wrapped && !s.nftApproved) + Number(!s.wrapped) +
    Number(s.receiptAllowance < units) + Number(s.permitAmount < units || s.permitExpiry <= s.now) + 1 : null
  const activeStep = step === 'quote' || step === 'sell' ? 2 : units && units > 0n && !inputError ? 1 : 0
  const refreshingQuote = Boolean(quote && (!quoteValid || issue || phase === 'quote_expired'))
  const estimatedOutput = quoteValid ? quote!.output : preview?.output ?? indicative
  const requiresGas = phase === 'insufficient_gas' && Boolean(step)
  const actionLabel = t.busy ? 'Processing…' : wrongNetwork ? 'Switch to ' + t.profile.switchLabel
    : !t.account ? input && !inputError ? 'Connect wallet' : 'Enter a sale amount'
    : requiresGas ? 'Check ETH balance'
    : step === 'sell' ? phase === 'wallet_rejected' ? 'Review sale again' : 'Review quote'
    : step === 'quote' && refreshingQuote ? 'Refresh quote'
    : step ? actionLabels[step] : !input && !issue ? 'Enter a sale amount' : 'Sale unavailable'

  function setAmount(value: string) {
    persistAmount(value)
    setQuote(null)
    setPreviousOutput(null)
    setReviewOpen(false)
  }
  async function reviewQuote() {
    if (!s || units === null) return
    const result = await t.getQuote(s.requestId, units)
    if (!result) { setReviewOpen(false); return }
    setPreviousOutput(quote && quote.output !== result.output ? quote.output : null)
    setQuote(result)
    setReviewOpen(true)
  }
  async function act() {
    if (!t.account) { await t.connect(); return }
    if (wrongNetwork) { await t.switchNetwork(); return }
    if (!s || units === null || !step) return
    if (requiresGas) { await t.recheckGas(); return }
    if (step === 'quote') { await reviewQuote(); return }
    if (step === 'sell') { setReviewOpen(true); return }
    await t.execute(step, s.requestId, units)
  }
  async function confirmSale() {
    if (!s || !quote || units === null || blocked || refreshingQuote || step !== 'sell') return
    setReviewOpen(false)
    const updated = await t.execute('sell', s.requestId, units, quote)
    if (updated) {
      setPreviousOutput(quote.output !== updated.output ? quote.output : null)
      setQuote(updated)
      setReviewOpen(true)
    }
  }
  const confirmedRequest = t.snapshot?.requests.find(item => item.requestId === t.tx.requestId)
  const confirmedRetained = confirmed?.retained ?? (confirmedRequest && !t.loading ? confirmedRequest.balance : undefined)
  const confirmedShare = confirmedRequest && confirmedRetained !== undefined
    ? percent(rights(confirmedRetained, confirmedRequest.nominal, confirmedRequest.supply, confirmedRequest.wrapperWeth, false).originalBps) : null

  return <div className="tunas-frame tunas-page tunas-sell-page">
    <h1 className="tunas-page-title">{isAlpha && s ? 'Withdrawal #' + s.requestId : 'Sell withdrawal rights.'}</h1>
    <EnvironmentStatus />
    {confirmed ? <section className="tunas-paper-ticket tunas-sale-card" aria-labelledby="sale-receipt-title">
      <h2 id="sale-receipt-title" className="tunas-section-title">Sale complete</h2>
      <div>
        <p className="text-sm text-muted-foreground">Received in your wallet</p>
        <DisplayAmount value={fmt(confirmed.payment, 18)} unit="WETH" />
      </div>
      <Terms rows={[
        ['You sold', fmt(confirmed.units, 18) + ' units'],
        ['You keep', confirmedShare && confirmedRetained !== undefined
          ? <><strong data-testid="retained-rights">{confirmedShare}</strong> · {fmt(confirmedRetained, 18)} units</> : 'Refresh for your remaining rights'],
      ]} />
      <Link href="/app/claims" className="tunas-first-action tunas-action-link">View remaining rights</Link>
      <TransactionStatus compact />
      <Button variant="ghost" onClick={() => setDismissedHash(t.tx.hash ?? '')}>Make another sale</Button>
    </section> : noDemoRights ? <section className="tunas-panel tunas-sale-card">
      <h2 className="tunas-section-title">No demo withdrawal</h2>
      <p className="text-muted-foreground">This wallet has no eligible demo withdrawal. You can walk through an example without signing.</p>
      <Link href="/app/demo" className="tunas-first-action tunas-action-link">Explore demo</Link>
      <Button variant="ghost" onClick={t.disconnect}>Use a different wallet</Button>
    </section> : t.snapshot && <section aria-label="Sell withdrawal rights">
      <ol className="tunas-sale-progress" aria-label="Sale progress">
        {['Amount', 'Wallet access', 'Review & sell'].map((name, index) => <li key={name} aria-current={index === activeStep ? 'step' : undefined}>{name}</li>)}
      </ol>
      <div className="tunas-panel tunas-sale-card">
        <div className="tunas-request-picker">
          <span className="tunas-request-title">{s ? 'Request #' + s.requestId : 'Unavailable'}</span>
          {s && <span className="tunas-request-state">{sourceLabel(s)}</span>}
          {!isAlpha && <>
            <ChevronDownIcon className="pointer-events-none absolute right-1 top-1/2 size-4 -translate-y-1/2" aria-hidden />
            <select aria-label="Request" value={requestId || ''} disabled={t.busy || unresolved} onChange={event => { setSelected(event.target.value); setQuote(null); setPreviousOutput(null); setReviewOpen(false) }}>
              {t.snapshot.requests.map(item => <option key={item.requestId} value={item.requestId}>#{item.requestId} · {sourceLabel(item)}</option>)}
            </select>
          </>}
        </div>
        <div className="grid gap-2">
          <label htmlFor="sale-units" className="text-sm font-semibold">Receipt units to sell</label>
          <div className="tunas-amount-row">
            <Input ref={amountField} id="sale-units" name="sale-units" autoComplete="off" className="bg-transparent! px-3 text-[28px]! font-medium tabular-nums" inputMode="decimal" placeholder="0" value={input}
              onChange={event => setAmount(event.target.value)} disabled={!s || t.busy || unresolved} aria-invalid={Boolean(inputError)} aria-describedby="sale-help" />
            {t.account ? <Button variant="ghost" size="sm" disabled={!s || t.busy || unresolved || maximum <= 0n} onClick={() => setAmount(fmt(maximum, 18))}>Max {fmt(maximum)}</Button>
              : <span className="mr-3 text-sm text-muted-foreground">units</span>}
          </div>
          <p id="sale-help" aria-live="polite" className={'text-sm ' + (inputError ? 'text-destructive' : 'text-muted-foreground')}>
            {inputError || (s ? fmt(s.nominal) + ' units in this request' + (!t.account && !issue ? ' · Bid limit ' + fmt(maximum) : '') : 'Withdrawal data is unavailable.')}
          </p>
        </div>
        <div className="tunas-sale-estimate">
          <Terms rows={[
            [quoteValid ? 'Minimum received' : t.account ? 'Estimate' : 'Bid estimate',
              <><strong data-testid="weth-output">{!issue && estimatedOutput !== undefined ? fmt(estimatedOutput, 18) : '—'}</strong>{!issue && estimatedOutput !== undefined && ' WETH'}</>],
            ['You keep', retained === null || kept === null ? <span data-testid="retained-rights">Connect to view</span>
              : <><strong data-testid="retained-rights">{percent(retained)}</strong> · {fmt(kept, 18)} units</>],
          ]} />
        </div>
        {issue && <p className="text-sm text-muted-foreground" role="status">{issue} {(s?.finalized || s?.settled) && <Link className="ml-2 underline" href="/app/claims">View claims</Link>}</p>}
        {t.account && s && owned === 0n && !issue && <p className="text-sm text-muted-foreground">This wallet has no rights for this request.</p>}
        <section className="tunas-sale-action" aria-label="Sale action">
          {walletSteps !== null && <p className="text-sm text-muted-foreground">Fees paid in {t.profile.explorer ? 'Base Sepolia ETH' : 'test ETH'}.</p>}
          {!unresolved && <Button ref={reviewAction} className="tunas-first-action"
            disabled={t.account ? (wrongNetwork ? t.busy : blocked || !step) : t.connecting || !input || Boolean(inputError) || Boolean(issue)}
            onClick={act}>{actionLabel}</Button>}
          {t.account && !wrongNetwork && step && !unresolved && !showsProgress && !statusHeadings[phase] && <p className="text-sm text-muted-foreground" aria-live="polite">
            {walletSteps === 1 ? 'One wallet confirmation left.' : walletSteps + ' wallet confirmations left.'} {saleActionHelp[step]}
          </p>}
          {!showsProgress && t.tx.message && phase !== 'idle' && <div className="tunas-sale-status">
            {statusHeadings[phase] && <h2 className="font-semibold">{statusHeadings[phase]}</h2>}
            <TransactionStatus compact />
          </div>}
          {unresolved && phase === 'idle' && <TransactionStatus compact />}
        </section>
      </div>
      <div className="tunas-sale-details">
        <details className="tunas-disclosure text-sm">
          <summary>Bid details <ChevronDownIcon className="size-4" aria-hidden /></summary>
          <Terms rows={[
            ['Bid price', s ? fmt(s.price) + ' WETH per unit' : '—'],
            ['Bid capacity', s ? fmt(s.remaining) + ' units' : '—'],
            ['Bid expiry', s && s.until > 0n ? new Date(Number(s.until) * 1000).toLocaleString('en-GB') : 'No active bid'],
          ]} />
          <Button variant="ghost" size="sm" onClick={() => t.refresh()} disabled={t.busy || t.loading}>Refresh bid</Button>
        </details>
        {!t.account && <Link href="/app/demo" className="tunas-text-link">Explore demo</Link>}
      </div>
    </section>}
    {!t.snapshot && !t.loading && <Link href="/app/demo" className="tunas-text-link">Explore demo</Link>}
    {!t.snapshot && unresolved && <TransactionStatus compact />}
    <Dialog open={reviewOpen && Boolean(quote)} onOpenChange={setReviewOpen}>
      {quote && <DialogContent className="tunas-review-dialog" initialFocus={reviewTitle} finalFocus={() => {
        const target = editRequested.current ? amountField.current : reviewAction.current
        editRequested.current = false
        return target
      }}>
        <DialogHeader>
          <DialogTitle ref={reviewTitle} tabIndex={-1}>{refreshingQuote ? 'Quote expired' : previousOutput !== null ? 'Quote changed' : 'Review your sale.'}</DialogTitle>
          <DialogDescription>{refreshingQuote ? 'Refresh the quote for the same amount.' : 'Check the minimum payment before you confirm in your wallet.'}</DialogDescription>
        </DialogHeader>
        {refreshingQuote ? <Button className="tunas-first-action" disabled={t.busy} onClick={reviewQuote}>Refresh quote</Button> : <>
          <div>
            {previousOutput !== null && <p className="mb-2 text-sm text-muted-foreground">Previous minimum: {fmt(previousOutput, 18)} WETH</p>}
            <p className="mb-2 font-semibold">{previousOutput === null ? 'Minimum you receive' : 'New minimum you receive'}</p>
            <DisplayAmount value={fmt(quote.output, 18)} unit="WETH" />
          </div>
          <Terms rows={[
            ['Withdrawal', 'Request #' + s?.requestId],
            ['You sell', fmt(quote.units, 18) + ' units'],
            ['You keep', retained === null ? '—' : percent(retained) + ' · ' + fmt(kept ?? 0n, 18) + ' units'],
          ]} />
          <div className="tunas-review-tear grid gap-3">
            <p className="text-sm text-muted-foreground">{quote.executionFee !== undefined
              ? 'Estimated execution fee: ' + fmt(quote.executionFee, 18) + ' ETH. Your wallet shows the total network fee.'
              : 'Your wallet shows the network fee.'}</p>
            <Button className="tunas-first-action" disabled={blocked || step !== 'sell'} onClick={confirmSale}>Sell {fmt(quote.units, 18)} units</Button>
            <Button className="w-fit" variant="ghost" onClick={() => { editRequested.current = true; setReviewOpen(false) }}>Edit amount</Button>
          </div>
        </>}
      </DialogContent>}
    </Dialog>
  </div>
}
