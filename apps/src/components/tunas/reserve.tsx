"use client"

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useTunas } from './provider'
import { EnvironmentStatus, Metric, TransactionHash, fmt, sourceLabel } from './shared'
import { bidIssue, UNIT } from '@/lib/tunas/domain'

export function Reserve() {
  const t = useTunas()
  const snapshot = t.snapshot
  return <div className="tunas-page mx-auto flex w-full max-w-[1184px] flex-1 flex-col gap-6 p-4 md:p-8"><div><h1 className="text-2xl font-semibold tracking-tight">Reserve</h1><p className="mt-2 max-w-prose text-base leading-6 text-muted-foreground">Kas terdanai dan inventory dibaca langsung dari kontrak. Panel baca-saja.</p></div>
    <EnvironmentStatus />
    <dl className="grid divide-y border-y md:grid-cols-3 md:divide-x md:divide-y-0"><Metric label="Kas reserve" value={snapshot ? fmt(snapshot.cash) + ' WETH' : '—'} detail="Klaim WETH di PoolManager" /><Metric label="Kas berkomitmen" value={snapshot ? fmt(snapshot.committed) + ' WETH' : '—'} detail="Tidak tersedia untuk penarikan bebas" /><Metric label="Kas bebas" value={snapshot ? fmt(snapshot.free) + ' WETH' : '—'} detail="Kas dikurangi komitmen" /></dl>
    <Card><CardHeader><CardTitle>Request dan inventory</CardTitle><CardDescription>Inventory receipt adalah klaim ERC6909 milik reserve di PoolManager.</CardDescription></CardHeader><CardContent><Table><TableHeader><TableRow>{['Request', 'Status', 'Harga / unit', 'Kapasitas', 'Kas bid', 'Inventory', 'Expiry'].map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader><TableBody>{snapshot?.requests.map(s => <TableRow key={s.requestId}><TableCell>#{s.requestId}</TableCell><TableCell className="min-w-44">{bidIssue(s) || 'Bid didanai'}<span className="block text-sm text-muted-foreground">{sourceLabel(s)}</span></TableCell><TableCell>{fmt(s.price)} WETH</TableCell><TableCell>{fmt(s.remaining)} units</TableCell><TableCell>{fmt(s.cash)} WETH</TableCell><TableCell>{fmt(s.inventory)} units</TableCell><TableCell className="min-w-40">{s.until > 0n ? new Date(Number(s.until) * 1000).toLocaleString('id-ID') : 'Tidak ada bid'}</TableCell></TableRow>)}</TableBody></Table></CardContent></Card>
    <Card><CardHeader><CardTitle>Haircut dan biaya</CardTitle></CardHeader><CardContent className="max-w-prose space-y-4 text-sm"><p className="text-base font-medium">Haircut break-even sebelum biaya: {snapshot?.requests.filter(s => s.price > 0n).map(s => '#' + s.requestId + ': ' + (Number((UNIT - s.price) * 10000n / UNIT) / 100).toLocaleString('id-ID') + '%').join('; ') || 'Belum tersedia'}.</p><p className="text-muted-foreground">Asumsi biaya yang dialokasikan adalah 0 WETH per unit. Setelah biaya c, batas haircut impas adalah 1 − harga − c. Biaya operator, recovery dan modal belum dialokasikan pada run ini. Ini bukan jaminan profit reserve.</p><p className="text-muted-foreground">Operasi fund, bid, release dan recycle tetap dilakukan melalui skrip operator.</p></CardContent></Card>
    {t.deployment?.manifest.transactions && <Card><CardHeader><CardTitle>Bukti deployment tercatat</CardTitle><CardDescription>Hash transaksi pada manifest deployment aktif.</CardDescription></CardHeader><CardContent className="space-y-4">{Object.entries(t.deployment.manifest.transactions).map(([name, transaction]) => <div key={name} className="space-y-2 text-sm"><p className="font-medium">{name} · block {transaction.blockNumber}</p><p className="break-all font-mono text-sm"><TransactionHash hash={transaction.hash} explorer={t.profile.explorer} /></p></div>)}</CardContent></Card>}
  </div>
}
