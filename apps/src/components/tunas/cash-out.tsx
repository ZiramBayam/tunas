"use client"

import { useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { ChevronDownIcon } from 'lucide-react'
import { actionLabels, useTunas } from './provider'
import { EnvironmentStatus, TransactionStatus, Terms, fmt, percent, sourceLabel } from './shared'
import { bidIssue, nextSaleStep, parseAmount, rights, salePreview, UNIT } from '@/lib/tunas/domain'
import type { Quote } from '@/lib/tunas/client'
import Link from 'next/link'

export function CashOut() {
  const t = useTunas()
  const [selected, setSelected] = useState('')
  const [input, setInput] = useState('10')
  const [quote, setQuote] = useState<Quote | null>(null)
  useEffect(() => { setQuote(null); setInput('') }, [t.draftVersion])
  useEffect(() => { if (t.tx.phase === 'complete' && t.tx.action === 'sell') { setQuote(null); setInput('') } }, [t.tx.phase, t.tx.action])
  const s = t.snapshot?.requests.find(item => item.requestId === selected) || t.snapshot?.requests.find(item => item.scene === 'pending')
  const units = parseAmount(input)
  let inputError = '', preview: ReturnType<typeof salePreview> | null = null
  if (s && input) {
    try { if (units === null) throw new Error('Gunakan angka desimal, maksimal 18 digit di belakang koma.'); preview = salePreview(s, units) }
    catch (reason) { inputError = (reason as Error).message }
  }
  const issue = s ? bidIssue(s) : null
  const quoteValid = Boolean(quote && s && units !== null && quote.deploymentId === t.deployment?.manifest.deploymentId && quote.units === units && quote.price === s.price && quote.until === s.until && quote.receipt.toLowerCase() === s.receipt.toLowerCase())
  const step = s && units !== null ? nextSaleStep(s, units, quoteValid) : null
  const blocked = t.busy || t.loading || !t.snapshot || t.network !== t.profile.chainId || t.tx.phase === 'unknown_or_timeout'
  const owned = s ? (s.wrapped && !s.closed ? s.balance : s.owner && !s.claimed ? s.rawNominal : 0n) : 0n
  const maximum = s ? (s.remaining < (s.wrapped ? s.balance : s.nominal) ? s.remaining : s.wrapped ? s.balance : s.nominal) : 0n
  const retained = preview && s ? rights(preview.retained, s.nominal, s.supply, s.wrapperWeth, false).originalBps : null
  const expiry = s && s.until > s.now ? s.until - s.now : 0n
  const remainingTransactions = s && step && units !== null ? Number(!s.wrapped && !s.nftApproved) + Number(!s.wrapped)
    + Number(s.receiptAllowance < units) + Number(s.permitAmount < units || s.permitExpiry <= s.now) + 1 : null
  const estimatedOutput = quoteValid ? quote!.output : preview?.output
  const setAmount = (value: string) => { setInput(value); setQuote(null) }
  async function act() {
    if (!t.account) { await t.connect(); return }
    if (!s || units === null || !step) return
    if (step === 'quote') { setQuote(await t.getQuote(s.requestId, units)); return }
    if (step === 'sell' && !quoteValid) return
    await t.execute(step, s.requestId, units, quoteValid ? quote! : undefined)
    if (step === 'sell') setQuote(null)
  }
  return <div className="tunas-page mx-auto flex w-full max-w-[1184px] flex-1 flex-col gap-6 p-4 md:p-8">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-2xl font-semibold tracking-tight">Cairkan sebagian</h1><p className="mt-2 max-w-prose text-base leading-6 text-muted-foreground">Jual sebagian hak withdrawal {t.profile.explorer ? 'mock Lido' : 'Lido'} untuk WETH. Sisa hak tetap milikmu.</p></div>
      <label className="flex items-center gap-2 text-sm">Request<span className="relative"><select className="h-12 max-w-full appearance-none rounded-lg border border-input bg-card pl-4 pr-12 text-base" value={s?.requestId || ''} disabled={!t.snapshot || t.busy} onChange={event => { setSelected(event.target.value); setQuote(null); setInput('') }}>{!t.snapshot && <option value="">Belum tersedia</option>}{t.snapshot?.requests.map(item => <option key={item.requestId} value={item.requestId}>#{item.requestId} · {item.scene === 'pending' ? 'Pending' : item.scene === 'finalized' ? 'Finalized' : 'Historical'}</option>)}</select><ChevronDownIcon className="pointer-events-none absolute right-4 top-4 size-4" /></span></label>
    </div>
    <EnvironmentStatus />
    <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-y py-4 sm:grid-cols-3" aria-label="Ringkasan request">
      <div><dt className="text-sm text-muted-foreground">Nominal hak awal</dt><dd className="font-medium tabular-nums">{s ? fmt(s.nominal) + ' units' : '—'}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Hak di wallet</dt><dd className="font-medium tabular-nums">{t.account && s ? fmt(owned) + ' units' : '—'}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Status request</dt><dd className="font-medium">{s ? sourceLabel(s) : 'Belum diperiksa'}</dd></div>
    </dl>
    <Card className="overflow-hidden gap-0 py-0">
      <CardContent className="grid px-0 lg:grid-cols-[1.15fr_1fr]">
      <section aria-labelledby="sale-amount-heading" className="min-w-0 space-y-6 p-4 sm:p-8">
        <h2 id="sale-amount-heading" className="text-xl font-semibold">Jumlah yang dijual</h2>
        <div className="space-y-2"><div className="flex items-center justify-between gap-2"><label htmlFor="sale-units" className="text-sm font-medium">Receipt units</label><Button variant="ghost" size="sm" disabled={!s || t.busy || maximum <= 0n} onClick={() => setAmount(fmt(maximum, 18))}>Maksimum</Button></div>
          <Input id="sale-units" className="h-16 text-2xl! font-medium tabular-nums" inputMode="decimal" placeholder="0" value={input} onChange={event => setAmount(event.target.value)} disabled={!s || t.busy} aria-invalid={Boolean(inputError)} aria-describedby="sale-help" />
          <p id="sale-help" className={'text-sm ' + (inputError ? 'text-destructive' : 'text-muted-foreground')}>{inputError || (s ? s.wrapped && !t.account ? 'Hubungkan wallet untuk memeriksa saldo receipt milikmu.' : 'Maksimal ' + fmt(maximum) + ' units berdasarkan kapasitas dan saldo yang relevan.' : 'Data belum tersedia.')}</p>
        </div>
        <div className="space-y-4"><label htmlFor="sale-slider" className="text-sm">Persentase nominal awal</label><input id="sale-slider" aria-label="Persentase nominal awal" type="range" className="tunas-slider w-full" aria-valuetext={preview ? percent(preview.soldBps) : '0%'} style={{ '--sold-percent': (preview ? Number(preview.soldBps) / 100 : 0) + '%' } as React.CSSProperties} min="0" max="10000" step="1" value={preview ? Number(preview.soldBps) : 0} disabled={!s || t.busy} onChange={event => s && setAmount(fmt(s.nominal * BigInt(event.target.value) / 10000n, 18))} /><div className="flex justify-between text-sm text-muted-foreground"><span>0%</span><span>50%</span><span>100%</span></div>
          <div className="grid grid-cols-4 gap-2">{[10, 25, 50, 75].map(value => <Button className="tunas-preset" aria-pressed={preview?.soldBps === BigInt(value * 100)} variant="outline" key={value} disabled={!s || t.busy} onClick={() => s && setAmount(fmt(s.nominal * BigInt(value) / 100n, 18))}>{value}%</Button>)}</div>
        </div>
        <div className="tunas-rights border-t pt-6"><h3 className="mb-4 text-base font-semibold">Pembagian hak</h3>
          <Progress value={preview ? Number(preview.soldBps) / 100 : 0} aria-label="Hak yang dijual" />
          <div className="mt-4 grid grid-cols-2 gap-4 text-sm"><div><p className="text-muted-foreground">Bagian dijual</p><p className="mt-2 text-2xl font-semibold tabular-nums">{preview ? percent(preview.soldBps) : '—'}</p></div><div className="text-right"><p className="text-muted-foreground">Hak awal yang ditahan</p><p className="mt-2 text-2xl font-semibold tabular-nums" data-testid="retained-rights">{retained === null ? '—' : percent(retained)}</p></div></div>
          <p className="mt-4 text-sm text-muted-foreground">{preview ? fmt(preview.retained) + ' units mengikuti bagian payout aktual yang tersisa.' : 'Nominal awal bukan jaminan payout.'}</p>
        </div>
        {s && !s.wrapped && !issue && <p className="text-sm text-muted-foreground">Bid didanai. Eksekusi tersedia setelah NFT dibungkus dan selama bid masih berlaku.</p>}
        {issue && <div className="rounded-lg border p-4 text-sm" role="status">{issue} {(s?.finalized || s?.settled) && <Link className="inline-flex min-h-12 items-center underline" href="/app/claims">Buka hak tersisa</Link>}</div>}
        {t.account && s && !s.wrapped && !s.owner && <p className="text-sm text-muted-foreground">Wallet ini bukan pemilik NFT request. Aksi wrap dinonaktifkan.</p>}
      </section>
      <section aria-labelledby="sale-result-heading" className="min-w-0 space-y-4 border-t bg-muted/40 p-4 sm:p-8 lg:border-t-0 lg:border-l">
        <div><h2 id="sale-result-heading" className="text-xl font-semibold">Diterima sekarang</h2><p className="mt-2 text-sm text-muted-foreground">{quoteValid ? 'Hasil simulasi penjualan' : 'Perkiraan dari bid terdanai'}</p></div>
        <p className="break-words tunas-output font-semibold tabular-nums"><span data-testid="weth-output">{!issue && estimatedOutput !== undefined ? fmt(estimatedOutput) : '—'}</span> <span className="tunas-output-unit">WETH</span></p>
        {!issue && estimatedOutput !== undefined && <details className="text-sm"><summary className="min-h-12 cursor-pointer content-center py-2 text-muted-foreground">Lihat presisi penuh</summary><p className="mt-2 break-all">{fmt(estimatedOutput, 18)} WETH</p></details>}
        <Terms rows={[
          ['Harga per unit', s ? fmt(s.price) + ' WETH' : '—'],
          ['Diskon nominal', preview ? fmt(preview.discount) + ' WETH / ' + percent((UNIT - s!.price) * 10000n / UNIT) : '—'],
          ['Minimum output', quoteValid ? fmt(quote!.output, 18) + ' WETH' : <span className="tunas-detail-note">Perlu quote setelah wrap</span>],
          ['Kapasitas bid', s ? fmt(s.remaining) + ' units' : '—'],
        ]} />
        {s && s.until > 0n && <p className="text-sm text-muted-foreground">Bid berakhir {new Date(Number(s.until) * 1000).toLocaleString('id-ID')}</p>}
        <Button className="min-h-12 w-full" disabled={t.account ? blocked || !step : t.connecting} onClick={act}>{t.busy ? 'Memproses…' : !t.account ? 'Hubungkan wallet' : step ? actionLabels[step] : 'Penjualan tidak tersedia'}</Button>
        <p className="text-sm text-muted-foreground">{t.account && remainingTransactions !== null ? remainingTransactions + ' transaksi wallet tersisa. ' : ''}Siapkan ETH untuk gas. Kapasitas bid bisa berubah sebelum transaksi selesai.</p>
        {quoteValid && <p className="text-sm">Minimum {fmt(quote!.output, 18)} WETH. Deadline transaksi satu detik sebelum bid berakhir.</p>}
        <details className="border-t pt-2 text-sm">
          <summary className="min-h-12 cursor-pointer content-center text-muted-foreground">Gas dan detail bid</summary>
          <Terms rows={[
            ['Gas quote', quoteValid ? quote!.gas.toString() + ' gas (bukan biaya total)' : 'Belum tersedia'],
            ['Estimasi biaya gas', 'Belum tersedia'],
            ['Estimasi antrean', 'Belum tersedia'],
            ['Sisa waktu bid', s ? expiry.toString() + ' detik (chain)' : '—'],
          ]} />
        </details>
      </section>
      </CardContent>
    </Card>
    <TransactionStatus />
  </div>
}
