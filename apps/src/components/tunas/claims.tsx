"use client"

import { Button } from '@/components/ui/button'
import { useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, PageIntro, TransactionStatus, Terms, fmt, percent, sourceLabel } from './shared'
import { canClaimRaw, rights } from '@/lib/tunas/domain'
import type { RequestState } from '@/lib/tunas/client'

const sections = [
  ['redeem', 'Ready to redeem'],
  ['pending', 'Pending'],
  ['claim', 'Ready to claim'],
  ['complete', 'Payout history'],
] as const

function claimStage(s: RequestState) {
  if (s.settled && s.balance > 0n) return 'redeem'
  if (s.claimed || s.settled) return 'complete'
  return s.finalized ? 'claim' : 'pending'
}

function ClaimCard({ state: s, blocked }: { state: RequestState; blocked: boolean }) {
  const t = useTunas()
  const raw = !s.wrapped || s.closed
  const held = raw && s.owner && !s.claimed ? s.rawNominal : s.balance
  const payout = rights(held, s.nominal, s.supply, s.wrapperWeth, s.settled)
  const allHeld = s.wrapped && !s.closed && !s.settled && s.supply > 0n && s.balance === s.supply
  const stage = claimStage(s)
  return <article className="tunas-panel tunas-claim-card" data-kind={stage}>
    <div>
      <h3>Request #{s.requestId}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{raw ? 'Withdrawal NFT' : 'Wrapped receipt'} · {sourceLabel(s)}</p>
    </div>
    {stage === 'redeem' && payout.redeemable !== null && <div>
      <p className="mb-2 text-sm text-muted-foreground">Redeemable now</p>
      <DisplayAmount value={fmt(payout.redeemable, 18)} unit="WETH" />
    </div>}
    {stage === 'pending' && <div className="tunas-amount-display" data-percentage>
      <span>{t.account ? percent(payout.originalBps) : '—'}</span><span>of the original withdrawal right held</span>
    </div>}
    {stage === 'claim' && <p className="text-sm text-muted-foreground">{raw ? 'Claim ETH directly to your wallet.' : 'Settle the wrapper, then redeem WETH.'}</p>}
    {stage === 'pending' && <p className="text-sm text-muted-foreground">WETH becomes available after the request is claimed.</p>}
    <Terms rows={[
      ['Original withdrawal', fmt(s.nominal) + ' units'],
      ['Receipt units held', t.account ? fmt(s.balance) + ' units' : '—'],
      ...(stage === 'pending' ? [] : [['Original right held', t.account ? percent(payout.originalBps) : '—']] as [string, string][]),
      ['Outstanding supply', fmt(s.supply) + ' units'],
    ]} />
    <div className="tunas-claim-actions">
      {canClaimRaw(s) && <Button disabled={blocked} onClick={() => t.execute('claimRaw', s.requestId, 0n)}>Claim ETH</Button>}
      {!raw && stage === 'claim' && <Button disabled={blocked} onClick={() => t.execute('claim', s.requestId, 0n)}>Claim to wrapper</Button>}
      {stage === 'redeem' && <Button disabled={blocked} onClick={() => t.execute('redeem', s.requestId, s.balance)}>Redeem WETH</Button>}
      {allHeld && <Button variant="outline" disabled={blocked} onClick={() => {
        if (window.confirm('Return the NFT to your wallet? This burns all receipt units and closes the wrapper permanently.')) void t.execute('unwrap', s.requestId, s.balance)
      }}>Return NFT</Button>}
    </div>
    {s.wrapped && !s.closed && !s.settled && s.balance > 0n && !allHeld && <p className="text-sm text-muted-foreground">Return NFT is available only when you hold all outstanding receipt units.</p>}
    {s.settled && s.supply === 0n && <p className="text-sm">All receipt units have been redeemed.</p>}
  </article>
}

export function Claims() {
  const t = useTunas()
  const blocked = t.busy || t.loading || !t.account || t.network !== t.profile.chainId || t.tx.phase === 'unknown_or_timeout'
  const requests = t.snapshot?.requests || []
  return <div className="tunas-frame tunas-page">
    <PageIntro title="Claims">Track the rights you still hold and collect payouts that are ready.</PageIntro>
    <EnvironmentStatus />
    {!t.account && <div className="tunas-panel flex flex-wrap items-center justify-between gap-3 p-4"><p className="text-sm">Connect your wallet to see your rights and payouts.</p><Button onClick={t.connect}>Connect wallet</Button></div>}
    <div className="tunas-claims-grid">
      {sections.map(([kind, title]) => {
        const matches = requests.filter(request => claimStage(request) === kind)
        if (!matches.length) return null
        return <section key={kind} className="tunas-claim-section" data-kind={kind}>
          <h2 className="tunas-section-title">{title}</h2>
          {matches.map(s => <ClaimCard key={s.requestId} state={s} blocked={blocked} />)}
        </section>
      })}
    </div>
    <TransactionStatus />
  </div>
}
