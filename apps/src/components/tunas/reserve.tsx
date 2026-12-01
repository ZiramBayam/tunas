"use client"

import { ChevronDownIcon } from 'lucide-react'
import { useTunas } from './provider'
import { DisplayAmount, EnvironmentStatus, PageIntro, Terms, TransactionHash, fmt, sourceLabel } from './shared'
import { bidIssue, UNIT } from '@/lib/tunas/domain'
import { AlphaReserve } from './alpha-reserve'
import type { RequestState } from '@/lib/tunas/client'

function bidFields(s: RequestState): [string, string][] {
  return [
    ['Price per unit', s.until > 0n ? fmt(s.price) + ' WETH' : '—'],
    ['Bid capacity', s.until > 0n ? fmt(s.remaining) + ' units' : '—'],
    ['Bid cash', s.until > 0n ? fmt(s.cash) + ' WETH' : '—'],
    ['Inventory', fmt(s.inventory) + ' units'],
    ['Expiry', s.until > 0n ? new Date(Number(s.until) * 1000).toLocaleString('en-GB') : 'No active bid'],
  ]
}

export function Reserve() {
  const t = useTunas()
  const snapshot = t.snapshot
  const cash = [
    ['Reserve cash', snapshot?.cash],
    ['Committed to bids', snapshot?.committed],
    ['Free cash', snapshot?.free],
  ] as const
  const requests = snapshot?.requests || []
  return <div className="tunas-frame tunas-page">
    <PageIntro title="Reserve">{snapshot?.alpha ? 'Reserve cash, funded bids, and test withdrawal inventory.' : 'Read-only view of reserve cash, funded bids, and receipt inventory.'}</PageIntro>
    <EnvironmentStatus />
    <dl className="tunas-reserve-cash">
      {cash.map(([label, balance]) => <div key={label}><dt>{label}</dt><dd>
        <DisplayAmount value={balance === undefined ? '—' : fmt(balance)} unit="WETH" />
      </dd></div>)}
    </dl>
    {snapshot?.alpha && <AlphaReserve />}
    <section aria-labelledby="reserve-inventory">
      <h2 className="tunas-section-title mb-4" id="reserve-inventory">Requests & inventory</h2>
      <div className="tunas-panel tunas-reserve-table-wrap">
        <table className="tunas-reserve-table">
          <thead><tr>{['Request', 'Status', 'Price per unit', 'Bid capacity', 'Bid cash', 'Inventory', 'Expiry'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{requests.map(s => <tr key={s.requestId}>
            <td>#{s.requestId}</td>
            <td>{bidIssue(s) || 'Funded bid'}<span className="block text-muted-foreground">{sourceLabel(s)}</span></td>
            {bidFields(s).map(([label, value]) => <td key={label}>{value}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="tunas-reserve-mobile">
        {requests.map(s => <article className="tunas-panel tunas-claim-card" key={s.requestId}>
          <div><h3>Request #{s.requestId}</h3><p className="mt-1 text-sm text-muted-foreground">{bidIssue(s) || 'Funded bid'} · {sourceLabel(s)}</p></div>
          <Terms rows={bidFields(s)} />
        </article>)}
      </div>
    </section>
    <div className="grid gap-x-8 md:grid-cols-2">
      <details className="tunas-disclosure">
        <summary>Haircut & costs <ChevronDownIcon className="size-4" aria-hidden /></summary>
        <div className="space-y-3 pb-4 text-sm">
          <p>Break-even haircut before costs {requests.filter(s => s.price > 0n).map(s => '#' + s.requestId + ' · ' + (Number((UNIT - s.price) * 10000n / UNIT) / 100).toLocaleString('en-GB') + '%').join(', ') || 'Unavailable'}.</p>
          <p className="text-muted-foreground">Per-unit costs reduce the break-even haircut by the same amount. The demo excludes operator, recovery, and capital costs.</p>
        </div>
      </details>
      {t.deployment?.manifest.transactions && <details className="tunas-disclosure">
        <summary>Deployment transactions <ChevronDownIcon className="size-4" aria-hidden /></summary>
        <div className="grid gap-4 pb-4 text-sm">{Object.entries(t.deployment.manifest.transactions).map(([name, tx]) => <div key={name}>
          <p className="font-medium">{name} · block {tx.blockNumber}</p>
          <p className="break-all font-mono"><TransactionHash hash={tx.hash} explorer={t.profile.explorer} /></p>
        </div>)}</div>
      </details>}
    </div>
  </div>
}
