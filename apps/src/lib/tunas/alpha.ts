import { encodeFunctionData, parseAbi, type Address } from 'viem'
import type { Deployment, Snapshot, TransactionCall } from './client'
import { ZERO } from './domain'

const inventoryAbi = parseAbi([
  'function availableIds() view returns (uint256[])',
  'function stockIds() view returns (uint256[])',
  'function requestFor(address) view returns (uint256)',
  'function slots(uint256) view returns (address receipt,address recipient,uint128 nominal,uint128 payout,uint64 expiryAtTake,bool finalized,bool retired)',
  'function escrowedPayout() view returns (uint256)',
  'function factory() view returns (address)',
  'function hook() view returns (address)',
  'function queue() view returns (address)',
  'function curator() view returns (address)',
  'function take(uint256)',
  'function prepare(uint128) payable returns (uint256,address)',
  'function finalize(uint256)',
  'function retire(uint256)',
])
const alphaHookAbi = parseAbi([
  'function swapFills(address) view returns (uint256)',
  'function capitalOwner() view returns (address)',
  'function curator() view returns (address)',
  'function fund(uint256)',
  'function bid(address,uint256,uint256,uint64) returns ((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks))',
])
const wethAbi = parseAbi([
  'function deposit() payable',
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
])
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export type AlphaSlot = {
  requestId: string
  receipt: Address
  recipient: Address
  nominal: bigint
  payout: bigint
  expiryAtTake: bigint
  finalized: boolean
  retired: boolean
}
type RequestAction =
  | { kind: 'takeStock'; requestId: string }
  | { kind: 'finalizeStock'; requestId: string }
  | { kind: 'retireStock'; requestId: string }
type ReserveAction = { kind: 'wrapReserveEth' | 'approveReserveWeth' | 'fundReserve'; amount: bigint }
export type AlphaAction = RequestAction | ReserveAction
  | { kind: 'prepareStock'; nominal: bigint; payout: bigint }
  | { kind: 'postStockBid'; requestId: string; units: bigint; price: bigint; expiry: bigint }

export async function readAlphaSlot(d: Deployment, requestId: string, blockNumber?: bigint): Promise<AlphaSlot> {
  const [receipt, recipient, nominal, payout, expiryAtTake, finalized, retired] = await d.client.readContract({
    address: d.manifest.contracts.inventory, abi: inventoryAbi, functionName: 'slots',
    args: [BigInt(requestId)], blockNumber,
  })
  return { requestId, receipt, recipient, nominal, payout, expiryAtTake, finalized, retired }
}

export async function readAlpha(d: Deployment, blockNumber: bigint, account?: Address) {
  if (d.manifest.environment !== 'base-sepolia-alpha') return null
  const { inventory, factory, hook, queue, weth } = d.manifest.contracts
  const inventoryRead = { address: inventory, abi: inventoryAbi, blockNumber } as const
  const hookRead = { address: hook, abi: alphaHookAbi, blockNumber } as const
  const [available, ids, mine, escrowed, boundFactory, boundHook, boundQueue, curator, hookCurator, capitalOwner] =
    await Promise.all([
      d.client.readContract({ ...inventoryRead, functionName: 'availableIds' }),
      d.client.readContract({ ...inventoryRead, functionName: 'stockIds' }),
      account ? d.client.readContract({ ...inventoryRead, functionName: 'requestFor', args: [account] }) : 0n,
      d.client.readContract({ ...inventoryRead, functionName: 'escrowedPayout' }),
      d.client.readContract({ ...inventoryRead, functionName: 'factory' }),
      d.client.readContract({ ...inventoryRead, functionName: 'hook' }),
      d.client.readContract({ ...inventoryRead, functionName: 'queue' }),
      d.client.readContract({ ...inventoryRead, functionName: 'curator' }),
      d.client.readContract({ ...hookRead, functionName: 'curator' }),
      d.client.readContract({ ...hookRead, functionName: 'capitalOwner' }),
    ])
  if (!same(boundFactory, factory) || !same(boundHook, hook) || !same(boundQueue, queue) ||
      !same(curator, hookCurator) || !same(curator, d.manifest.roles!.curator) || !same(capitalOwner, d.manifest.roles!.capitalOwner))
    throw new Error('The alpha inventory bindings do not match the deployment.')
  if (ids.length > 16 || available.some(id => !ids.includes(id))) throw new Error('The alpha inventory is inconsistent.')
  const operator = Boolean(account && (same(account, curator) || same(account, capitalOwner)))
  const visible = operator ? ids : available.slice(0, 1)
  const slots = await Promise.all([...new Set(mine ? [...visible, mine] : visible)].map(id => readAlphaSlot(d, id.toString(), blockNumber)))
  const assigned = mine ? slots.find(slot => slot.requestId === mine.toString()) : undefined
  if (slots.some(slot => slot.receipt === ZERO || slot.retired) || (assigned && !same(assigned.recipient, account!)))
    throw new Error('The request inventory could not be verified.')
  const [filledUnits, wethAllowance] = await Promise.all([
    assigned ? d.client.readContract({ ...hookRead, functionName: 'swapFills', args: [assigned.receipt] }) : 0n,
    account && same(account, capitalOwner) ? d.client.readContract({
      address: weth, abi: wethAbi, functionName: 'allowance', args: [account, hook], blockNumber,
    }) : 0n,
  ])
  return { available: available.map(String), stock: ids.map(String), slots, assigned, filledUnits, escrowed, curator, capitalOwner, wethAllowance }
}

export type AlphaSnapshot = Awaited<ReturnType<typeof readAlpha>>

export function alphaActionCall(d: Deployment, state: Snapshot, account: Address, action: AlphaAction): TransactionCall {
  const { alpha } = state
  if (!alpha) throw new Error('The alpha inventory is unavailable.')
  const { inventory, hook, weth } = d.manifest.contracts
  const curator = same(account, alpha.curator)
  const capitalOwner = same(account, alpha.capitalOwner)
  const inventoryCall = (data: TransactionCall['data'], value?: bigint) => ({ to: inventory, data, value })
  if (action.kind === 'takeStock') {
    if (alpha.assigned || !alpha.available.includes(action.requestId)) throw new Error('This withdrawal is no longer available.')
    return inventoryCall(encodeFunctionData({ abi: inventoryAbi, functionName: 'take', args: [BigInt(action.requestId)] }))
  }
  if (action.kind === 'finalizeStock') {
    const slot = alpha.assigned
    if (!slot || slot.finalized || slot.requestId !== action.requestId || (!alpha.filledUnits && state.now < slot.expiryAtTake))
      throw new Error('Sell part of your withdrawal or wait for the bid to expire.')
    return inventoryCall(encodeFunctionData({ abi: inventoryAbi, functionName: 'finalize', args: [BigInt(action.requestId)] }))
  }
  if (action.kind === 'prepareStock' || action.kind === 'postStockBid' || action.kind === 'retireStock') {
    if (!curator) throw new Error('Connect the curator wallet.')
    if (action.kind === 'prepareStock')
      return inventoryCall(encodeFunctionData({ abi: inventoryAbi, functionName: 'prepare', args: [action.nominal] }), action.payout)
    if (!alpha.stock.includes(action.requestId)) throw new Error('This request is no longer in stock.')
    if (action.kind === 'retireStock')
      return inventoryCall(encodeFunctionData({ abi: inventoryAbi, functionName: 'retire', args: [BigInt(action.requestId)] }))
    const slot = alpha.slots.find(item => item.requestId === action.requestId)
    if (!slot || action.units >= slot.nominal) throw new Error('The bid must leave some withdrawal rights with the seller.')
    return { to: hook, data: encodeFunctionData({ abi: alphaHookAbi, functionName: 'bid', args: [slot.receipt, action.units, action.price, action.expiry] }) }
  }
  if (!capitalOwner) throw new Error('Connect the capital owner wallet.')
  if (action.kind === 'wrapReserveEth')
    return { to: weth, data: encodeFunctionData({ abi: wethAbi, functionName: 'deposit' }), value: action.amount }
  if (action.kind === 'approveReserveWeth')
    return { to: weth, data: encodeFunctionData({ abi: wethAbi, functionName: 'approve', args: [hook, action.amount] }) }
  if (action.kind === 'fundReserve')
    return { to: hook, data: encodeFunctionData({ abi: alphaHookAbi, functionName: 'fund', args: [action.amount] }) }
  throw new Error('Unknown alpha action.')
}
