"use client"

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { canClaimRaw, rights } from '@/lib/tunas/domain'
import { walletAccessEnabled } from '@/lib/tunas/client'
import { CashOut } from './cash-out'
import { useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, PageIntro, Terms, TransactionHash, TransactionStatus, fmt, percent } from './shared'

export function AlphaMarket() {
  const t = useTunas()
  const { snapshot, account, tx } = t
  const alpha = snapshot?.alpha
  const assigned = alpha?.assigned
  const position = snapshot?.requests.find(item => item.requestId === assigned?.requestId)
  const offer = snapshot?.requests.find(item => item.requestId === alpha?.available[0])
  const expired = Boolean(assigned && snapshot && snapshot.now >= assigned.expiryAtTake)
  const filled = Boolean(alpha?.filledUnits)
  const wrongNetwork = Boolean(account && t.network !== t.profile.chainId)
  const blocked = !walletAccessEnabled || !snapshot || t.busy || t.loading || tx.phase === 'unknown_or_timeout'

  if (walletAccessEnabled && position && assigned && !assigned.finalized && !expired && !filled) return <CashOut />

  return <div className="tunas-frame tunas-page tunas-sell-page">
    <PageIntro title={position ? 'Withdrawal #' + position.requestId : 'Your withdrawals'}>
      Use test ETH and a funded bid to try a partial sale on Base Sepolia.
    </PageIntro>
    <EnvironmentStatus />
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(235px,1fr)]">
      <section className="tunas-paper-ticket tunas-sale-card">
        {!walletAccessEnabled ? <>
          <h2 className="tunas-section-title">Wallet access paused</h2>
          <p className="text-muted-foreground">Explore the withdrawal flow without a wallet.</p>
          <Link className="tunas-first-action tunas-action-link" href="/app/demo">Explore walkthrough</Link>
        </> : wrongNetwork ? <>
          <h2 className="tunas-section-title">Use Base Sepolia</h2>
          <Button className="tunas-first-action" disabled={t.busy} onClick={t.switchNetwork}>Switch to Base Sepolia</Button>
        </> : !assigned ? <>
          <h2 className="tunas-section-title">{offer ? 'Take a funded test withdrawal.' : !snapshot && t.loading ? 'Checking inventory…' : 'No funded withdrawals available'}</h2>
          {offer && <>
            <DisplayAmount value={fmt(offer.nominal, 18)} unit="units" />
            <Terms rows={[
              ['Bid price', fmt(offer.price, 18) + ' WETH per unit'],
              ['Bid capacity', fmt(offer.remaining, 18) + ' units'],
              ['Bid expiry', new Date(Number(offer.until) * 1000).toLocaleString('en-GB')],
            ]} />
            <Button className="tunas-first-action" disabled={blocked || t.connecting}
              onClick={() => account ? t.executeAlpha({ kind: 'takeStock', requestId: offer.requestId }) : t.connect()}>
              {account ? 'Get test withdrawal' : 'Connect wallet'}
            </Button>
          </>}
          {!offer && snapshot && <p className="text-muted-foreground">Try again after the curator adds a funded bid.</p>}
          <Link className="tunas-text-link" href="/app/demo">Explore walkthrough</Link>
        </> : position && <>
          {!assigned.finalized ? <>
            <h2 className="tunas-section-title">{filled ? 'Your partial sale is confirmed.' : 'Your bid expired'}</h2>
            {tx.sale && tx.requestId === position.requestId && <>
              <DisplayAmount value={fmt(tx.sale.payment, 18)} unit="WETH received" />
              {tx.hash && <TransactionHash hash={tx.hash} explorer={t.profile.explorer} label="View sale" />}
            </>}
            <p className="text-muted-foreground">Your test payout is funded. Finalize this withdrawal to claim what you kept.</p>
            <Button className="tunas-first-action" disabled={blocked}
              onClick={() => t.executeAlpha({ kind: 'finalizeStock', requestId: position.requestId })}>
              {filled ? 'Finalize test withdrawal' : 'Finish without selling'}
            </Button>
          </> : position.settled && position.balance > 0n ? <>
            <h2 className="tunas-section-title">Ready to redeem</h2>
            <DisplayAmount value={fmt(rights(position.balance, position.nominal, position.supply, position.wrapperWeth, true).redeemable ?? 0n, 18)} unit="WETH" />
            <Button className="tunas-first-action" disabled={blocked}
              onClick={() => t.execute('redeem', position.requestId, position.balance)}>Redeem WETH</Button>
          </> : canClaimRaw(position) || (position.wrapped && !position.claimed) ? <>
            <h2 className="tunas-section-title">Withdrawal finalized</h2>
            <p className="text-muted-foreground">Claim the payout for this request.</p>
            <Button className="tunas-first-action" disabled={blocked}
              onClick={() => t.execute(canClaimRaw(position) ? 'claimRaw' : 'claim', position.requestId, 0n)}>
              {canClaimRaw(position) ? 'Claim ETH' : 'Claim payout'}
            </Button>
          </> : <>
            <h2 className="tunas-section-title">No payout left to collect</h2>
            {tx.action === 'redeem' && tx.payout !== undefined && <DisplayAmount value={fmt(tx.payout, 18)} unit="WETH received" />}
            <Link className="tunas-text-link" href="/app/claims">View payout history</Link>
          </>}
        </>}
        {tx.message && <TransactionStatus compact />}
      </section>
      <aside className="tunas-panel p-5">
        <h2 className="mb-3 text-lg font-semibold">Position details</h2>
        <Terms rows={position && assigned ? [
          ['Request', '#' + position.requestId],
          ['Payout funded', fmt(assigned.payout, 18) + ' ETH'],
          ['Original rights held', percent((position.wrapped ? position.balance : position.owner ? position.nominal : 0n) * 10000n / position.nominal)],
          ['Units sold through v4', fmt(alpha?.filledUnits ?? 0n, 18)],
        ] : [['Funded withdrawals', String(alpha?.available.length ?? '—')]]} />
      </aside>
    </div>
  </div>
}
