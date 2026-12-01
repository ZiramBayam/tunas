import { parseAbi, parseEventLogs, type Address, type Hash, type Log } from 'viem'
import type { Deployment } from './client'

const transferAbi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
const fillAbi = parseAbi(['event BidFilled(address indexed receipt, uint256 units, uint256 wethOutput)'])
const equals = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()
const historyKey = (deploymentId: Hash, account: Address) => 'tunas:payout:' + deploymentId + ':' + account.toLowerCase()
const validHash = (value: unknown): value is Hash => typeof value === 'string' && /^0x[\da-fA-F]{64}$/.test(value)

export function walletWethPayment(logs: Log[], weth: Address, from: Address, account: Address) {
  const transfers = parseEventLogs({ abi: transferAbi, logs: logs.filter(log => equals(log.address, weth)) })
    .filter(log => equals(log.args.from, from) && equals(log.args.to, account))
  return transfers.length ? transfers.reduce((total, log) => total + log.args.value, 0n) : null
}

export function salePayment(d: Deployment, logs: Log[], wrapper: Address, account: Address, expectedUnits?: string) {
  const { hook, weth, poolManager } = d.manifest.contracts
  const fills = parseEventLogs({ abi: fillAbi, logs: logs.filter(log => equals(log.address, hook)) })
    .filter(log => equals(log.args.receipt, wrapper))
  const payment = walletWethPayment(logs, weth, poolManager, account)
  if (fills.length !== 1 || fills[0].args.wethOutput !== payment ||
      (expectedUnits && fills[0].args.units.toString() !== expectedUnits)) return null
  return { units: fills[0].args.units, payment }
}

function savedPayouts(deploymentId: Hash, account: Address): Hash[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(historyKey(deploymentId, account)) || '[]')
    return Array.isArray(saved) ? saved.filter(validHash).slice(0, 30) : []
  } catch { return [] }
}

export function rememberPayout(d: Deployment, account: Address, hash: Hash) {
  try {
    const key = historyKey(d.manifest.deploymentId, account)
    localStorage.setItem(key, JSON.stringify([...new Set([hash, ...savedPayouts(d.manifest.deploymentId, account)])].slice(0, 30)))
  } catch { /* The confirmed transaction remains visible for this session. */ }
}

export async function payoutHistory(d: Deployment, account: Address, activityHash?: Hash,
  alphaPosition?: { requestId: string; receipt: Address }) {
  const positions = alphaPosition ? [alphaPosition] : d.manifest.receipts
  const hashes = [...new Set([...(activityHash ? [activityHash] : []), ...savedPayouts(d.manifest.deploymentId, account), ...(d.manifest.payoutHashes ?? [])])]
  const outcomes = await Promise.allSettled(hashes.map(async hash => {
    const receipt = await d.client.getTransactionReceipt({ hash })
    if (receipt.status !== 'success') return []
    return positions.flatMap(item => {
      const payment = walletWethPayment(receipt.logs, d.manifest.contracts.weth, item.receipt, account)
      return payment === null ? [] : [{ hash, requestId: item.requestId, payment, block: receipt.blockNumber }]
    })
  }))
  return outcomes.flatMap(outcome => outcome.status === 'fulfilled' ? outcome.value : [])
    .sort((left, right) => left.block === right.block ? 0 : left.block > right.block ? -1 : 1)
}
