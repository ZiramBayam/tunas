"use client"

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ChevronDownIcon, LoaderCircleIcon, RefreshCwIcon, LogOutIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { ThemeToggle } from '@/components/theme-toggle'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTunas } from './provider'
import { formatAmount } from '@/lib/tunas/domain'
import { deploymentProfile, isAlpha, walletAccessEnabled } from '@/lib/tunas/client'
import type { RequestState } from '@/lib/tunas/client'

export const fmt = formatAmount
export function percent(bps: bigint) { return (Number(bps) / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 }) + '%' }
export function sourceLabel(s: RequestState) {
  return s.closed ? 'Wrapper closed' : s.settled ? (s.supply === 0n ? 'Fully redeemed' : 'Ready to redeem')
    : s.claimed ? 'Claimed' : s.finalized ? 'Ready to claim' : 'Pending'
}
const appNavigation = [
  ['/app', isAlpha ? 'Your withdrawals' : 'Sell rights'],
  ['/app/claims', 'Claims'],
  ['/app/reserve', 'Reserve'],
  ['/app/epoch', 'Epoch'],
]

export function AppHeader() {
  const pathname = usePathname().replace(/\/$/, '')
  const readOnly = pathname === '/app/demo' || pathname === '/app/epoch'
  return <header className="tunas-header">
    <div className="tunas-frame tunas-nav">
      <div className="tunas-nav-brand">
        <Link href="/" aria-label="Tunas home" className="tunas-wordmark">TUNAS</Link>
        <span className="tunas-network">{readOnly ? 'Walkthrough' : deploymentProfile.label}</span>
      </div>
      <nav aria-label="App navigation">
        {appNavigation.map(([href, name]) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}
          className="tunas-nav-link">{name}</Link>)}
      </nav>
      {!readOnly && walletAccessEnabled && <WalletMenu />}
    </div>
  </header>
}

function WalletMenu() {
  const { account } = useTunas()
  return <div className="tunas-nav-wallet">
    <div className="tunas-desktop-wallet"><ThemeToggle /><WalletButton /></div>
    <details className="tunas-wallet-menu">
      <summary aria-label="Wallet options">{account ? account.slice(0, 6) + '…' + account.slice(-4) : 'Wallet'}<ChevronDownIcon aria-hidden className="size-3" /></summary>
      <div className="tunas-panel"><WalletButton /><div className="flex items-center gap-1 text-sm"><ThemeToggle />Appearance</div></div>
    </details>
  </div>
}

export function WalletButton() {
  const t = useTunas()
  return <div className="flex min-w-0 items-center gap-2">
    <Button className="tunas-wallet-button min-h-10" variant="outline" size="sm" disabled={t.connecting || t.busy} onClick={() => t.account && t.network !== t.profile.chainId ? t.switchNetwork() : t.connect()}>
      {t.connecting ? 'Connecting…' : t.account ? t.network !== t.profile.chainId ? 'Switch to ' + t.profile.switchLabel : t.account.slice(0, 6) + '…' + t.account.slice(-4) : 'Connect wallet'}
    </Button>
    {t.account && <Button variant="ghost" size="icon" aria-label="Disconnect wallet" title="Disconnect wallet" onClick={t.disconnect} disabled={t.busy || t.connecting}><LogOutIcon className="size-4" /></Button>}
  </div>
}
export function EnvironmentStatus() {
  const t = useTunas()
  return <section className="tunas-environment" aria-label="Wallet and deployment">
    <div aria-live="polite" className="space-y-4">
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

export function PageIntro({ title, children }: { title: string; children?: React.ReactNode }) {
  const t = useTunas()
  return <div className="tunas-page-intro">
    <div className="tunas-page-heading">
      <h1 className="tunas-page-title">{title}</h1>
      <Button size="sm" variant="ghost" className="tunas-refresh" onClick={() => t.refresh()} disabled={t.loading || t.busy}>
        <RefreshCwIcon aria-hidden className={'size-4 ' + (t.loading ? 'motion-safe:animate-spin' : '')} />Refresh data
      </Button>
    </div>
    {children && <p>{children}</p>}
  </div>
}

export function DisplayAmount({ value, unit, testId }: { value: string; unit: string; testId?: string }) {
  return <div className="tunas-amount-display"><span data-testid={testId}>{value}</span>{' '}<span>{unit}</span></div>
}

const progressTitles: Record<string, string> = {
  validating: 'Preparing transaction',
  awaiting_wallet: 'Confirm in your wallet',
  submitted: 'Waiting for confirmation',
  repriced: 'Waiting for confirmation',
  refreshing: 'Updating balances',
  unknown_or_timeout: 'Checking transaction status',
}
export function transactionProgressTitle(phase: string, busy: boolean) {
  return busy ? progressTitles[phase] : undefined
}

export function TransactionProgress() {
  const t = useTunas()
  const title = transactionProgressTitle(t.tx.phase, t.busy)
  return title ? <ProgressDialog title={title} /> : null
}

function ProgressDialog({ title }: { title: string }) {
  const t = useTunas()
  const [open, setOpen] = useState(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const restore = useRef<HTMLButtonElement>(null)
  const message = t.tx.phase === 'unknown_or_timeout' ? 'Looking for the transaction on-chain.' : t.tx.message
  return <>
    {!open && <Button ref={restore} className="tunas-progress-reopen" onClick={() => setOpen(true)}>
      <LoaderCircleIcon aria-hidden className="size-4 motion-safe:animate-spin" />View transaction progress
    </Button>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="tunas-progress-dialog" initialFocus={heading} finalFocus={() => restore.current ?? true}>
        <DialogHeader>
          <div className="tunas-progress-icon"><LoaderCircleIcon aria-hidden className="size-5 motion-safe:animate-spin" /></div>
          <DialogTitle ref={heading} tabIndex={-1} className="text-xl font-semibold">{title}</DialogTitle>
          <DialogDescription aria-live="polite" data-testid="tx-message">{message}</DialogDescription>
        </DialogHeader>
        {t.tx.hash && <p className="break-all text-sm" data-testid="tx-hash"><TransactionHash hash={t.tx.hash} explorer={t.profile.explorer} label="View transaction" /></p>}
        <DialogClose render={<Button variant="outline" />}>Keep browsing</DialogClose>
      </DialogContent>
    </Dialog>
  </>
}

export function TransactionStatus({ compact = false }: { compact?: boolean }) {
  const t = useTunas()
  if (!t.tx.message || transactionProgressTitle(t.tx.phase, t.busy)) return null
  const content = <>
    <p className="text-sm" data-testid="tx-message">{t.tx.message}</p>
    {t.tx.hash && <p className="break-all text-sm" data-testid="tx-hash"><TransactionHash hash={t.tx.hash} explorer={t.profile.explorer} label={compact ? 'View transaction' : undefined} /></p>}
    {t.tx.phase === 'unknown_or_timeout' && <Button variant="outline" onClick={t.recover} disabled={t.busy}>Check transaction status</Button>}
  </>
  return compact ? <div className="tunas-inline-status" role="status">{content}</div> : <Card><CardHeader><CardTitle>Transaction status</CardTitle></CardHeader><CardContent className="space-y-4" role="status">{content}</CardContent></Card>
}
export function Terms({ rows }: { rows: [string, React.ReactNode][] }) {
  return <dl className="tunas-terms">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

export function TransactionHash({ hash, explorer, label }: { hash: string; explorer: string | null; label?: string }) {
  return explorer ? <a href={explorer + '/tx/' + hash} className="underline" target="_blank" rel="noreferrer">{label ?? hash}</a> : hash
}
