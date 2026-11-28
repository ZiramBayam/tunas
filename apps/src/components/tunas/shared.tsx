"use client"

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RefreshCwIcon, WalletIcon, LogOutIcon, SproutIcon } from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTunas } from './provider'
import { formatAmount } from '@/lib/tunas/domain'
import type { RequestState } from '@/lib/tunas/client'

export const fmt = formatAmount
export function percent(bps: bigint) { return (Number(bps) / 100).toLocaleString('id-ID', { maximumFractionDigits: 2 }) + '%' }
export function sourceLabel(s: RequestState) {
  return s.closed ? 'Wrapper ditutup' : s.settled ? (s.supply === 0n ? 'Fully redeemed' : 'Payout tersedia')
    : s.claimed ? 'Sudah diklaim' : s.finalized ? 'Siap diklaim' : 'Dalam antrean'
}
const appNavigation = [
  ['/app', 'Cairkan sebagian'],
  ['/app/claims', 'Hak tersisa'],
  ['/app/reserve', 'Reserve'],
]

export function AppHeader() {
  const pathname = usePathname()
  return <header className="border-b bg-card">
    <div className="mx-auto grid max-w-[1184px] grid-cols-[auto_1fr] items-center gap-x-4 px-4 md:px-8 lg:grid-cols-[auto_1fr_auto] lg:gap-x-8">
      <Link href="/" aria-label="Tunas, beranda" className="flex min-h-12 items-center gap-2 py-4 text-xl font-semibold">
        <SproutIcon className="hidden size-5 text-primary sm:block" />Tunas
      </Link>
      <nav aria-label="Navigasi aplikasi" className="order-last col-span-2 flex gap-4 md:gap-8 lg:order-none lg:col-span-1">
        {appNavigation.map(([href, name]) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}
          className="flex min-h-12 items-center border-b-2 border-transparent text-sm text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:font-semibold aria-[current=page]:text-foreground">{name}</Link>)}
      </nav>
      <div className="flex items-center justify-end gap-2"><ThemeToggle /><WalletButton /></div>
    </div>
  </header>
}

export function WalletButton() {
  const t = useTunas()
  return <div className="flex min-w-0 items-center gap-2">
    <Button variant="outline" size="sm" disabled={t.connecting || t.busy} onClick={() => t.account && t.network !== t.profile.chainId ? t.switchNetwork() : t.connect()}>
      <WalletIcon className="size-4" />{t.connecting ? 'Menghubungkan…' : t.account ? t.network !== t.profile.chainId ? 'Pindah ke ' + t.profile.switchLabel : t.account.slice(0, 6) + '…' + t.account.slice(-4) : 'Hubungkan wallet'}
    </Button>
    {t.account && <Button variant="ghost" size="icon" aria-label="Putuskan koneksi" title="Putuskan koneksi" onClick={t.disconnect} disabled={t.busy}><LogOutIcon className="size-4" /></Button>}
  </div>
}
export function EnvironmentStatus() {
  const t = useTunas()
  return <section aria-label="Koneksi dan data">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      <span>{t.profile.label}</span>
      <Button size="sm" variant="ghost" className="px-2" onClick={() => t.refresh()} disabled={t.loading || t.busy}><RefreshCwIcon className={'size-4 ' + (t.loading ? 'animate-spin' : '')} />Perbarui data</Button>
    </div>
    <div aria-live="polite" className="space-y-4 [&:not(:empty)]:mt-4">
      {t.loading && !t.snapshot && <p className="rounded-lg border bg-muted/40 p-4 text-sm">Memeriksa deployment, request dan bid…</p>}
      {t.error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive" role="alert">{t.error}</p>}
      {t.walletError && <p className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive" role="alert">{t.walletError}</p>}
      {t.account && t.network !== t.profile.chainId && <p className="rounded-lg border border-destructive/30 p-4 text-sm text-destructive" role="alert">Hubungkan wallet ke {t.profile.walletLabel}. Transaksi dinonaktifkan.</p>}
    </div>
  </section>
}
export function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return <div className="min-w-0 p-6"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-2 break-words text-2xl font-semibold tabular-nums">{value}</dd>{detail && <dd className="mt-2 text-sm text-muted-foreground">{detail}</dd>}</div>
}
export function TransactionStatus() {
  const t = useTunas()
  if (!t.tx.message) return null
  return <Card><CardHeader><CardTitle>Status transaksi</CardTitle></CardHeader><CardContent className="space-y-4" role="status" aria-live="polite">
    <p className="text-sm" data-testid="tx-message">{t.tx.message}</p>
    {t.tx.hash && <p className="break-all font-mono text-sm" data-testid="tx-hash"><TransactionHash hash={t.tx.hash} explorer={t.profile.explorer} /></p>}
    {t.tx.phase === 'unknown_or_timeout' && <Button variant="outline" onClick={t.recover} disabled={t.busy}>Periksa hash tersimpan</Button>}
  </CardContent></Card>
}
export function Terms({ rows }: { rows: [string, React.ReactNode][] }) {
  return <dl className="space-y-4 text-sm">{rows.map(([label, value]) => <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-start gap-4" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 wrap-anywhere text-right text-base leading-6 font-medium tabular-nums">{value}</dd></div>)}</dl>
}

export function TransactionHash({ hash, explorer }: { hash: string; explorer: string | null }) {
  return explorer ? <a href={explorer + '/tx/' + hash} className="underline" target="_blank" rel="noreferrer">{hash}</a> : hash
}
