"use client"

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { actionLabels, useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, PageIntro, TransactionHash, TransactionStatus, fmt, percent } from './shared'
import { canClaimRaw, rights } from '@/lib/tunas/domain'
import { estimateClaim, walletAccessEnabled, type RequestState } from '@/lib/tunas/client'
import { payoutHistory } from '@/lib/tunas/payout'

type Stage = 'claim' | 'redeem' | 'pending'
type History = Awaited<ReturnType<typeof payoutHistory>>
const sections = [
  ['redeem', 'Ready to redeem'],
  ['claim', 'Ready to claim'],
  ['pending', 'In the queue'],
] as const

function claimStage(s: RequestState): Stage | null {
  if (s.settled && s.balance > 0n) return 'redeem'
  if (s.claimed || s.settled || (!s.wrapped || s.closed ? !s.owner : s.balance === 0n)) return null
  return s.finalized ? 'claim' : 'pending'
}

function ClaimCard({ state: s, stage, blocked }: { state: RequestState; stage: Stage; blocked: boolean }) {
  const t = useTunas()
  const raw = !s.wrapped || s.closed
  const held = raw && s.owner && !s.claimed ? s.rawNominal : s.balance
  const payout = rights(held, s.nominal, s.supply, s.wrapperWeth, s.settled)
  const allHeld = s.wrapped && !s.closed && !s.settled && s.supply > 0n && s.balance === s.supply
  const [estimate, setEstimate] = useState<bigint | null>(null)
  const { account, deployment } = t
  useEffect(() => {
    if (stage !== 'claim' || raw || !account || !deployment) return
    let current = true
    setEstimate(null)
    estimateClaim(deployment, s, account).then(value => { if (current) setEstimate(value) })
      .catch(() => { /* The claim remains available when an estimate cannot be read. */ })
    return () => { current = false }
  }, [stage, raw, account, deployment, s])

  return <article className="tunas-panel tunas-claim-card" data-kind={stage}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3>Request #{s.requestId}</h3>
      {stage === 'pending' && <span className="text-sm text-muted-foreground">Pending</span>}
    </div>
    {stage === 'pending' ? <>
      <p className="tunas-claim-share">{percent(payout.originalBps)} remaining</p>
      <p className="text-sm font-semibold">{fmt(held, 18)} units</p>
      <p className="text-sm text-muted-foreground">You can claim when the withdrawal finalizes.</p>
    </> : <>
      {!raw && <p className="text-sm text-muted-foreground">{stage === 'claim' ? '1 of 2 · Claim from queue' : '2 of 2 · Redeem to wallet'}</p>}
      <div className="tunas-claim-payout">
        <p className="text-sm font-semibold">{stage === 'claim' ? 'Estimated payout' : 'Available to redeem'}</p>
        {raw ? <p className="text-sm text-muted-foreground">Your wallet receives the ETH payout directly.</p>
          : stage === 'claim' && estimate === null ? <p className="text-sm text-muted-foreground">The amount will be verified after claim.</p>
          : <DisplayAmount value={fmt(stage === 'claim' ? estimate! : payout.redeemable ?? 0n, 18)} unit="WETH" />}
      </div>
      {!raw && <p className="text-sm text-muted-foreground">{stage === 'claim'
        ? 'Claim moves the payout out of the queue. You’ll redeem it to your wallet in step 2.'
        : 'Redeem to send this WETH to your wallet.'}</p>}
    </>}
    <div className="tunas-claim-actions">
      {canClaimRaw(s) && <Button className="tunas-first-action" disabled={blocked} onClick={() => t.execute('claimRaw', s.requestId, 0n)}>Claim ETH</Button>}
      {!raw && stage === 'claim' && <Button className="tunas-first-action" disabled={blocked} onClick={() => t.execute('claim', s.requestId, 0n)}>{actionLabels.claim}</Button>}
      {stage === 'redeem' && <Button className="tunas-first-action" disabled={blocked} onClick={() => t.execute('redeem', s.requestId, s.balance)}>Redeem WETH</Button>}
      {allHeld && <Button variant="outline" disabled={blocked} onClick={() => {
        if (window.confirm('Return the NFT to your wallet? This burns all receipt units and closes the wrapper permanently.')) void t.execute('unwrap', s.requestId, s.balance)
      }}>Return NFT</Button>}
    </div>
  </article>
}

export function Claims() {
  const t = useTunas()
  const { account, deployment } = t
  const [history, setHistory] = useState<{ key: string; payouts: History }>({ key: '', payouts: [] })
  const blocked = t.busy || t.loading || !account || t.network !== t.profile.chainId || t.tx.phase === 'unknown_or_timeout'
  const requests = account ? t.snapshot?.requests || [] : []
  const activityHash = t.tx.action === 'redeem' && t.tx.payout !== undefined ? t.tx.hash : undefined
  const positionId = t.snapshot?.alpha?.assigned?.requestId
  const positionReceipt = t.snapshot?.alpha?.assigned?.receipt
  const historyKey = deployment && account ? deployment.manifest.deploymentId + ':' + account.toLowerCase() : ''
  useEffect(() => {
    if (!deployment || !account) return
    let current = true
    const position = positionId && positionReceipt ? { requestId: positionId, receipt: positionReceipt } : undefined
    void payoutHistory(deployment, account, activityHash, position).then(payouts => { if (current) setHistory({ key: historyKey, payouts }) })
      .catch(() => { if (current) setHistory({ key: historyKey, payouts: [] }) })
    return () => { current = false }
  }, [deployment, account, activityHash, historyKey, positionId, positionReceipt])
  const historyChecked = history.key === historyKey
  const payouts = historyChecked ? history.payouts : []
  const hasActive = requests.some(request => claimStage(request))

  return <div className="tunas-frame tunas-page tunas-claims-page">
    <PageIntro title="Claims" />
    <EnvironmentStatus />
    {!account && <section className="tunas-panel tunas-sale-card">
      <h2 className="tunas-section-title">See your rights and payouts</h2>
      {walletAccessEnabled ? <Button className="tunas-first-action" onClick={t.connect}>Connect wallet</Button>
        : <p className="text-muted-foreground">Wallet access is paused for this alpha.</p>}
    </section>}
    {account && !t.loading && t.snapshot && !hasActive && historyChecked && payouts.length === 0 && <p className="text-muted-foreground">This wallet has no active claims or verified payouts.</p>}
    {sections.map(([kind, title]) => {
      const matches = requests.filter(request => claimStage(request) === kind)
      return matches.length > 0 && <section key={kind} className="tunas-claim-section">
        <h2 className="tunas-section-title">{title}</h2>
        {matches.map(s => <ClaimCard key={s.requestId} state={s} stage={kind} blocked={blocked} />)}
      </section>
    })}
    {payouts.length > 0 && <section className="tunas-claim-section">
      <h2 className="tunas-section-title">Payout history</h2>
      <ul className="tunas-payout-history tunas-panel">
        {payouts.map(item => <li key={item.hash + ':' + item.requestId}>
          <div><strong>Request #{item.requestId}</strong><p className="text-sm text-muted-foreground">Redeemed</p></div>
          <div><strong>{fmt(item.payment, 18)} WETH</strong><p className="text-sm"><TransactionHash hash={item.hash} explorer={t.profile.explorer} label="View transaction" /></p></div>
        </li>)}
      </ul>
    </section>}
    {activityHash && <p role="status" className="font-semibold">{t.tx.payout === 0n ? 'Redemption confirmed' : 'WETH received'}</p>}
    {t.tx.action !== 'sell' || t.tx.phase === 'unknown_or_timeout' ? <TransactionStatus compact /> : null}
  </div>
}
