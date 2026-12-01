import type { Address, Hash, Hex } from 'viem'
import type { Deployment, PendingTransaction } from './client'

type ChainTransaction = { from: Address; to: Address | null; nonce: number; hash: Hash; input: Hex; value: bigint }
type RecoveryClient = Pick<Deployment['client'], 'getTransaction' | 'getTransactionCount' | 'getBlockNumber' | 'getBlock'>
export type ReplacementReason = 'repriced' | 'replaced' | 'cancelled'
export function replacementReason(pending: PendingTransaction, tx: ChainTransaction): ReplacementReason {
  if (tx.from.toLowerCase() !== pending.account.toLowerCase()) throw new Error('The replacement transaction sender does not match.')
  if (tx.to?.toLowerCase() === pending.account.toLowerCase() && tx.value === 0n && tx.input === '0x') return 'cancelled'
  if (pending.to?.toLowerCase() === tx.to?.toLowerCase() && pending.input === tx.input && tx.value === BigInt(pending.value ?? '0')) return 'repriced'
  return 'replaced'
}
export async function locateTransaction(node: RecoveryClient, pending: PendingTransaction): Promise<{ hash: Hash; reason: ReplacementReason | null } | null> {
  const known = pending.hash ? { hash: pending.hash, reason: null } : null
  if (pending.hash) try {
    const original = await node.getTransaction({ hash: pending.hash })
    if (original.from.toLowerCase() !== pending.account.toLowerCase()) return known
    const altered = pending.to && pending.input && replacementReason(pending, original)
    return { hash: pending.hash, reason: altered && altered !== 'repriced' ? altered : null }
  } catch {
    // The original hash may disappear when a wallet replaces a pending transaction.
  }
  if (!Number.isSafeInteger(pending.nonce) || pending.nonce! < 0 || !pending.fromBlock || !/^\d+$/.test(pending.fromBlock))
    return known
  if (await node.getTransactionCount({ address: pending.account, blockTag: 'latest' }) <= pending.nonce!)
    return known
  const match = (tx: ChainTransaction) => tx.nonce === pending.nonce && tx.from.toLowerCase() === pending.account.toLowerCase()
  try {
    const transaction = await node.getTransaction({ sender: pending.account, nonce: pending.nonce! })
    if (match(transaction)) return { hash: transaction.hash, reason: replacementReason(pending, transaction) }
  } catch { /* Nodes without sender+nonce lookup are recovered from mined blocks below. */ }
  const latest = await node.getBlockNumber({ cacheTime: 0 })
  const start = BigInt(pending.fromBlock)
  // Bound work on an accidentally stale local cache; never infer success beyond this range.
  const floor = latest - start > 4096n ? latest - 4096n : start
  for (let end = latest; end >= floor; end -= 16n) {
    const numbers = Array.from({ length: Number(end - floor < 15n ? end - floor + 1n : 16n) }, (_, index) => end - BigInt(index))
    const blocks = await Promise.all(numbers.map(blockNumber => node.getBlock({ blockNumber, includeTransactions: true })))
    for (const block of blocks) {
      const transaction = block.transactions.find(tx => typeof tx !== 'string' && match(tx))
      if (transaction && typeof transaction !== 'string') return { hash: transaction.hash, reason: replacementReason(pending, transaction) }
    }
  }
  throw new Error('The nonce was used, but the replacement is missing from the recovery window. Check the wallet RPC before trying again.')
}
