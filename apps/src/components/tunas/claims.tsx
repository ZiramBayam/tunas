"use client"

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { useTunas } from './provider'
import { EnvironmentStatus, TransactionStatus, Terms, fmt, percent, sourceLabel } from './shared'
import { canClaimRaw, rights } from '@/lib/tunas/domain'

export function Claims() {
  const t = useTunas()
  const blocked = t.busy || t.loading || !t.account || t.network !== t.profile.chainId || t.tx.phase === 'unknown_or_timeout'
  return <div className="tunas-page mx-auto flex w-full max-w-[1184px] flex-1 flex-col gap-6 p-4 md:p-8"><div><h1 className="text-2xl font-semibold tracking-tight">Hak tersisa</h1><p className="mt-2 max-w-prose text-base leading-6 text-muted-foreground">Hak awal dan WETH yang dapat diredeem dihitung terpisah dari state chain.</p></div>
    <EnvironmentStatus />
    {!t.account && <div className="flex flex-wrap items-center justify-between gap-4 border-y py-4"><p className="text-sm">Hubungkan wallet untuk memeriksa kepemilikan dan payout.</p><Button onClick={t.connect}>Hubungkan wallet</Button></div>}
    <div className="grid gap-4 lg:grid-cols-2">{t.snapshot?.requests.map(s => {
      const raw = !s.wrapped || s.closed
      const heldRights = raw && s.owner && !s.claimed ? s.rawNominal : s.balance
      const r = rights(heldRights, s.nominal, s.supply, s.wrapperWeth, s.settled)
      const allHeld = s.wrapped && !s.closed && !s.settled && s.supply > 0n && s.balance === s.supply
      return <Card key={s.requestId}><CardHeader><CardTitle>Request #{s.requestId}</CardTitle><CardDescription>{sourceLabel(s)} · {raw ? 'NFT langsung' : 'Wrapped receipt'}</CardDescription></CardHeader><CardContent className="space-y-6">
        <Terms rows={[
          ['Nominal hak awal', fmt(s.nominal) + ' units'], ['Receipt milik wallet', t.account ? fmt(s.balance) + ' units' : '—'],
          ['Persentase hak awal', t.account ? percent(r.originalBps) : '—'],
          ['WETH redeemable sekarang', t.account && r.redeemable !== null ? fmt(r.redeemable) + ' WETH' : <span className="tunas-detail-note">Belum tersedia</span>],
          ['Outstanding supply', fmt(s.supply) + ' units'],
        ]} />
        {t.account && r.redeemable !== null && <details className="text-sm leading-6"><summary className="min-h-12 cursor-pointer content-center py-2 text-muted-foreground">Lihat payout presisi penuh</summary><p className="mt-2 break-all tabular-nums">{fmt(r.redeemable, 18)} WETH</p></details>}
        {canClaimRaw(s) && <Button className="w-full" disabled={blocked} onClick={() => t.execute('claimRaw', s.requestId, 0n)}>Klaim ETH langsung</Button>}
        {s.wrapped && s.finalized && !s.claimed && !s.settled && !s.closed && <Button className="w-full" disabled={blocked} onClick={() => t.execute('claim', s.requestId, 0n)}>Klaim payout ke wrapper</Button>}
        {s.settled && s.balance > 0n && <Button className="w-full" disabled={blocked} onClick={() => t.execute('redeem', s.requestId, s.balance)}>Redeem seluruh receipt ke WETH</Button>}
        {allHeld && <Button variant="outline" className="w-full" disabled={blocked} onClick={() => {
          if (window.confirm('Kembalikan NFT ke wallet? Seluruh receipt dibakar dan wrapper ditutup permanen.')) void t.execute('unwrap', s.requestId, s.balance)
        }}>Kembalikan NFT</Button>}
        {s.wrapped && !s.settled && s.balance > 0n && !allHeld && <p className="text-sm text-muted-foreground">Unwrap tidak tersedia: hak holder lain tetap dilindungi. Seluruh outstanding supply harus berada di satu wallet.</p>}
        {s.settled && s.supply === 0n && <p className="text-sm">Seluruh receipt sudah diredeem.</p>}
        <p className="text-sm text-muted-foreground">{raw ? 'NFT finalized dapat diklaim langsung dari antrean menjadi ETH. Pemilik NFT memegang seluruh hak atas payout aktual.' : 'Claim dan redeem receipt menghasilkan WETH. Persentase hak awal tetap memakai nominal issuance, meski holder lain sudah redeem.'}</p>
      </CardContent></Card>
    })}</div><TransactionStatus />
  </div>
}
