"use client"

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RefreshCwIcon, LogOutIcon } from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTunas } from './provider'
import { formatAmount } from '@/lib/tunas/domain'
import type { RequestState } from '@/lib/tunas/client'

export const fmt = formatAmount
export function percent(bps: bigint) { return (Number(bps) / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 }) + '%' }
export function sourceLabel(s: RequestState) {
  return s.closed ? 'Wrapper closed' : s.settled ? (s.supply === 0n ? 'Fully redeemed' : 'Ready to redeem')
    : s.claimed ? 'Claimed' : s.finalized ? 'Ready to claim' : 'Pending'
}
const appNavigation = [
  ['/app', 'Sell rights'],
  ['/app/claims', 'Claims'],
  ['/app/reserve', 'Reserve'],
]

export function AppHeader() {
  const pathname = usePathname()
  return <header className="tunas-header">
    <div className="tunas-frame tunas-nav">
      <Link href="/" aria-label="Tunas home" className="tunas-wordmark">
        TUNAS
      </Link>
      <nav aria-label="App navigation">
        {appNavigation.map(([href, name]) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}
          className="tunas-nav-link">{name}</Link>)}
      </nav>
      <div className="tunas-nav-wallet"><ThemeToggle /><WalletButton /></div>
    </div>
  </header>
}

export function WalletButton() {
  const t = useTunas()
  return <div className="flex min-w-0 items-center gap-2">
    <Button className="tunas-wallet-button min-h-10" variant="outline" size="sm" disabled={t.connecting || t.busy} onClick={() => t.account && t.network !== t.profile.chainId ? t.switchNetwork() : t.connect()}>
      {t.connecting ? 'Connecting…' : t.account ? t.network !== t.profile.chainId ? 'Switch to ' + t.profile.switchLabel : t.account.slice(0, 6) + '…' + t.account.slice(-4) : 'Connect wallet'}
    </Button>
    {t.account && <Button variant="ghost" size="icon" aria-label="Disconnect wallet" title="Disconnect wallet" onClick={t.disconnect} disabled={t.busy}><LogOutIcon className="size-4" /></Button>}
  </div>
}
export function EnvironmentStatus() {
  const t = useTunas()
  return <section className="tunas-environment" aria-label="Wallet and deployment">
    <div className="tunas-status-line">
      <span className="tunas-network">{t.profile.label}</span>
      <Button size="sm" variant="ghost" className="px-2" onClick={() => t.refresh()} disabled={t.loading || t.busy}><RefreshCwIcon className={'size-4 ' + (t.loading ? 'animate-spin' : '')} />Refresh data</Button>
    </div>
    <div aria-live="polite" className="space-y-4 [&:not(:empty)]:mt-4">
      {t.loading && !t.snapshot && <p className="rounded-lg border bg-muted/40 p-4 text-sm">Checking deployment, requests, and bids…</p>}
      {t.error && <div className="tunas-panel p-5" role="alert">
        <p className="text-lg font-semibold">Unable to load withdrawals</p>
        <p className="mt-1 text-sm text-muted-foreground">{t.error}</p>
      </div>}
      {t.walletError && <p className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive" role="alert">{t.walletError}</p>}
      {t.account && t.network !== t.profile.chainId && <p className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive" role="alert">Switch to {t.profile.walletLabel} to enable transactions.</p>}
    </div>
  </section>
}

export function PageIntro({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="tunas-page-intro"><h1 className="tunas-page-title">{title}</h1><p>{children}</p></div>
}

export function DisplayAmount({ value, unit, testId }: { value: string; unit: string; testId?: string }) {
  return <div className="tunas-amount-display"><span data-testid={testId}>{value}</span>{' '}<span>{unit}</span></div>
}
export function TransactionStatus() {
  const t = useTunas()
  if (!t.tx.message) return null
  return <Card><CardHeader><CardTitle>Transaction status</CardTitle></CardHeader><CardContent className="space-y-4" role="status" aria-live="polite">
    <p className="text-sm" data-testid="tx-message">{t.tx.message}</p>
    {t.tx.hash && <p className="break-all font-mono text-sm" data-testid="tx-hash"><TransactionHash hash={t.tx.hash} explorer={t.profile.explorer} /></p>}
    {t.tx.phase === 'unknown_or_timeout' && <Button variant="outline" onClick={t.recover} disabled={t.busy}>Check saved transaction</Button>}
  </CardContent></Card>
}
export function Terms({ rows }: { rows: [string, React.ReactNode][] }) {
  return <dl className="tunas-terms">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

export function TransactionHash({ hash, explorer }: { hash: string; explorer: string | null }) {
  return explorer ? <a href={explorer + '/tx/' + hash} className="underline" target="_blank" rel="noreferrer">{hash}</a> : hash
}
