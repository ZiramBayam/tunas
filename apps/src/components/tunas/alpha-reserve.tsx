"use client"

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { parseAmount, UNIT } from '@/lib/tunas/domain'
import { sameAccount, walletAccessEnabled } from '@/lib/tunas/client'
import { useTunas } from './provider'
import { Terms, TransactionStatus, fmt } from './shared'

export function AlphaReserve() {
  const t = useTunas()
  const [fundText, setFundText] = useState('0.005')
  const [nominalText, setNominalText] = useState('0.002')
  const [payoutText, setPayoutText] = useState('0.0019')
  const [selected, setSelected] = useState('')
  const [unitsText, setUnitsText] = useState('0.001')
  const [priceText, setPriceText] = useState('0.995')
  const [days, setDays] = useState('7')
  const st = t.snapshot
  const alpha = st?.alpha

  if (!alpha || !st) return null
  const curator = sameAccount(t.account, alpha.curator)
  const capitalOwner = sameAccount(t.account, alpha.capitalOwner)
  const blocked = !walletAccessEnabled || t.busy || t.loading || t.network !== t.profile.chainId || t.tx.phase === 'unknown_or_timeout'
  const fundAmount = parseAmount(fundText) ?? 0n
  const shortfall = fundAmount > (st.walletWeth ?? 0n) ? fundAmount - (st.walletWeth ?? 0n) : 0n
  const nominal = parseAmount(nominalText) ?? 0n
  const payout = parseAmount(payoutText) ?? 0n
  const requestId = alpha.stock.includes(selected) ? selected : alpha.stock.find(id => !alpha.available.includes(id)) ?? alpha.stock[0] ?? ''
  const slot = alpha.slots.find(item => item.requestId === requestId)
  const currentBid = st.requests.find(item => item.requestId === requestId)
  const units = parseAmount(unitsText) ?? 0n
  const price = parseAmount(priceText) ?? 0n
  const duration = /^[1-9]$|^1[0-4]$/.test(days) ? BigInt(days) * 86400n : 0n
  const required = (units * price + UNIT - 1n) / UNIT
  const canPrepare = nominal > 0n && nominal <= 10n ** 16n && payout > 0n && payout <= nominal && alpha.stock.length < 16
  const canBid = Boolean(slot && currentBid && currentBid.cash === 0n && units > 0n && units < slot.nominal &&
    price > 0n && price <= UNIT && duration > 0n && units * price >= UNIT && required <= st.free)
  return <section className="grid gap-4 py-5" aria-labelledby="alpha-reserve">
    <h2 className="tunas-section-title" id="alpha-reserve">Alpha inventory</h2>
    <div className="tunas-panel p-5">
      <Terms rows={[
        ['Available to take', String(alpha.available.length)],
        ['Unassigned inventory', String(alpha.stock.length)],
        ['Test payouts escrowed', fmt(alpha.escrowed, 18) + ' ETH'],
      ]} />
    </div>
    {(curator || capitalOwner) && <div className="grid gap-4 md:grid-cols-2">
      {capitalOwner && <section className="tunas-panel grid gap-3 p-5">
        <h3 className="text-lg font-semibold">Fund the reserve</h3>
        <label htmlFor="reserve-fund">Amount in WETH</label>
        <Input id="reserve-fund" inputMode="decimal" value={fundText} onChange={event => setFundText(event.target.value)} />
        <Button disabled={blocked || fundAmount <= 0n} onClick={() => t.executeAlpha(shortfall > 0n
          ? { kind: 'wrapReserveEth', amount: shortfall } : alpha.wethAllowance < fundAmount
            ? { kind: 'approveReserveWeth', amount: fundAmount } : { kind: 'fundReserve', amount: fundAmount })}>
          {shortfall > 0n ? 'Wrap test ETH' : alpha.wethAllowance < fundAmount ? 'Approve reserve funding' : 'Fund reserve'}
        </Button>
      </section>}
      {curator && <>
        <section className="tunas-panel grid gap-3 p-5">
          <h3 className="text-lg font-semibold">Prepare a test withdrawal</h3>
          <label htmlFor="stock-nominal">Withdrawal units</label>
          <Input id="stock-nominal" inputMode="decimal" value={nominalText} onChange={event => setNominalText(event.target.value)} />
          <label htmlFor="stock-payout">Payout funded in test ETH</label>
          <Input id="stock-payout" inputMode="decimal" value={payoutText} onChange={event => setPayoutText(event.target.value)} />
          <Button disabled={blocked || !canPrepare}
            onClick={() => t.executeAlpha({ kind: 'prepareStock', nominal, payout })}>Prepare test withdrawal</Button>
        </section>
        <section className="tunas-panel grid gap-3 p-5">
          <h3 className="text-lg font-semibold">Commit a funded bid</h3>
          <label htmlFor="bid-request">Stock request</label>
          <select id="bid-request" value={requestId} onChange={event => setSelected(event.target.value)} className="rounded-md border bg-card p-2">
            {!alpha.stock.length && <option value="">No unassigned requests</option>}
            {alpha.stock.map(id => <option key={id} value={id}>#{id}{alpha.available.includes(id) ? ' · Funded' : ''}</option>)}
          </select>
          <label htmlFor="bid-units">Bid capacity</label>
          <Input id="bid-units" inputMode="decimal" value={unitsText} onChange={event => setUnitsText(event.target.value)} />
          <label htmlFor="bid-price">WETH per unit</label>
          <Input id="bid-price" inputMode="decimal" value={priceText} onChange={event => setPriceText(event.target.value)} />
          <label htmlFor="bid-days">Expires in days</label>
          <Input id="bid-days" inputMode="numeric" value={days} onChange={event => setDays(event.target.value)} />
          <p className="text-sm text-muted-foreground">Locks {fmt(required, 18)} WETH. Capacity must leave some rights with the seller.</p>
          <Button disabled={blocked || !canBid}
            onClick={() => t.executeAlpha({ kind: 'postStockBid', requestId, units, price, expiry: st.now + duration })}>Fund bid</Button>
          {currentBid && currentBid.until <= st.now && <Button variant="outline" disabled={blocked}
            onClick={() => t.executeAlpha({ kind: 'retireStock', requestId })}>Retire stock</Button>}
        </section>
      </>}
    </div>}
    {(curator || capitalOwner) && <TransactionStatus compact />}
  </section>
}
