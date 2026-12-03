import type { Metadata } from 'next'
import { formatEther } from 'viem'
import replay from '../../../../../evidence/epoch-base-rehearsal.json'

export const metadata: Metadata = {
  title: 'Tunas · Curated liquidity epoch',
  description: 'Inspect a recorded two-LP Tunas vault replay.',
}

const stages = [
  ['funded', 'Two LPs fund the epoch', 'The LPs deposit 60 and 40 WETH.'],
  ['threeBids', 'Curator bids across three markets', 'Three bids commit 19.6 WETH each. The hook rejects a second clone that would exceed the same request’s 25 WETH cap.'],
  ['filled', 'Sellers fill through Universal Router', 'Two sales convert 15 nominal receipt units into 14.7 WETH. The sellers keep their remaining units.'],
  ['settled1', 'A modeled haircut reaches the vault', 'The first claim pays 97% of nominal. The vault recovers 9.7 WETH against its 9.8 WETH cost.'],
  ['settled2', 'The second redemption offsets the loss', 'The second claim returns 5 WETH against a cost of 4.9 WETH.'],
  ['closed', 'Anyone can close after expiry', 'The last bid expires and releases 19.6 WETH. Aggregate realized profit is zero, so the curator fee is zero.'],
  ['redeemed', 'LPs redeem the realized assets', 'Each LP withdraws their share. The vault finishes with zero cash and zero shares.'],
] as const

const metrics = [
  ['cash', 'Cash'],
  ['totalReserved', 'Committed cash'],
  ['freeCash', 'Uncommitted cash'],
  ['inventoryCost', 'Open inventory at cost'],
  ['proceeds', 'Redemption proceeds'],
  ['realizedPnL', 'Realized P&L'],
] as const

export default function EpochPage() {
  const sales = replay.transactions.filter(tx => tx.action.startsWith('execute('))
  const proof = [
    ['Router sale #1', sales[0]],
    ['Router sale #2', sales[1]],
    ['Rejected duplicate-request bid', replay.rejectedBid],
    ...replay.transactions.filter(tx => tx.action === 'redeem()').map((tx, i) => [`LP ${i + 1} redemption`, tx] as const),
  ] as const

  return <div className="tunas-frame tunas-page">
    <header className="mb-8">
      <h1 className="tunas-page-title">Curated liquidity epoch</h1>
      <p>Recorded Base Sepolia fork · Real Universal Router and PoolManager · Modeled withdrawal finalization</p>
    </header>
    <div className="grid gap-3">
      {stages.map(([key, title, note]) => <details className="tunas-panel p-5" key={key} open={key === 'threeBids'}>
        <summary className="cursor-pointer font-semibold">{title}</summary>
        <p className="my-3">{note}</p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {metrics.map(([field, label]) => <div key={field}>
            <dt className="text-sm">{label}</dt>
            <dd className="font-mono">{formatEther(BigInt(replay.snapshots[key][field]))} WETH</dd>
          </div>)}
        </dl>
      </details>)}
    </div>
    <section className="my-8" aria-labelledby="epoch-proof">
      <h2 id="epoch-proof" className="mb-3 text-lg font-semibold">Fork transaction receipts</h2>
      <ul className="grid gap-2">
        {proof.map(([name, tx]) => <li key={tx.hash}>
          <strong>{name}</strong> · Block {tx.blockNumber} · Status {tx.status}
          <code className="block break-all text-xs">{tx.hash}</code>
        </li>)}
      </ul>
    </section>
  </div>
}
