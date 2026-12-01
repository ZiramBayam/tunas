import { createPublicClient, createWalletClient, custom, decodeFunctionResult, defineChain, encodeFunctionData,
  getAddress, http, keccak256, type Abi, type Address, type EIP1193Provider, type Hash, type Hex } from 'viem'
import { baseSepolia } from 'viem/chains'
import { BASE_SEPOLIA_RPC, configuredEnvironment, deploymentProfiles, validateManifest, ZERO, type SaleState } from './domain'
import { permitAbi, poolKey, quoterAbi, queueExtraAbi, saleCalldata } from './route'
import { readAlpha, type AlphaAction, type AlphaSnapshot } from './alpha'

const environment = configuredEnvironment(process.env.NEXT_PUBLIC_TUNAS_DEPLOYMENT)
export const deploymentProfile = deploymentProfiles[environment]
export const isAlpha = environment === 'base-sepolia-alpha'
export const walletAccessEnabled = !isAlpha || process.env.NEXT_PUBLIC_TUNAS_ALPHA_WALLET === 'enabled'
const onBaseSepolia = environment !== 'local-fork'
const chain = (rpcUrl?: string) => defineChain({ id: deploymentProfile.chainId,
  name: onBaseSepolia ? 'Base Sepolia' : 'Tunas local Ethereum fork',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl ?? (onBaseSepolia ? BASE_SEPOLIA_RPC : 'http://127.0.0.1:8545')] } },
  blockExplorers: deploymentProfile.explorer ? { default: { name: 'BaseScan', url: deploymentProfile.explorer } } : undefined,
  contracts: onBaseSepolia ? { multicall3: baseSepolia.contracts.multicall3 } : undefined,
})

declare global { interface Window { ethereum?: EIP1193Provider } }

export async function loadDeployment() {
  const response = await fetch('/api/deployment/' + deploymentProfile.directory + deploymentProfile.manifest, { cache: 'no-store' })
  if (!response.ok) throw new Error('Deployment ' + deploymentProfile.walletLabel + ' is unavailable.')
  const manifest = validateManifest(await response.json(), environment)
  const abis: Record<string, Abi> = {}
  await Promise.all(Object.entries(manifest.build.abis).map(async ([name, entry]) => {
    const file = await fetch('/api/deployment/' + entry.file, { cache: 'no-store' })
    if (!file.ok) throw new Error('The deployment ABI is unavailable.')
    const bytes = await file.arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(v => v.toString(16).padStart(2, '0')).join('')
    if (hash !== entry.sha256) throw new Error('The ABI does not match the deployment.')
    abis[name] = JSON.parse(new TextDecoder().decode(bytes))
  }))
  const client = createPublicClient({ chain: chain(manifest.rpcUrl),
    batch: { multicall: onBaseSepolia },
    transport: http(manifest.rpcUrl, { batch: onBaseSepolia ? { batchSize: 10 } : false, timeout: 20000,
      retryCount: onBaseSepolia ? 2 : 0, retryDelay: 1200 }),
    pollingInterval: onBaseSepolia ? 2000 : 1000 })
  return { manifest, abis, client }
}
export type Deployment = Awaited<ReturnType<typeof loadDeployment>>
export async function verifyDeployment(d: Deployment, walletRpc?: Pick<Deployment['client'], 'getChainId' | 'getBlock' | 'getTransactionReceipt' | 'getCode'>) {
  const { manifest: m } = d
  const client = walletRpc || d.client
  if (await client.getChainId() !== m.chainId) throw new Error('The RPC chain ID differs from the manifest.')
  const [fork, anchor, receipt] = await Promise.all([
    m.environment === 'local-fork' ? client.getBlock({ blockNumber: BigInt(m.forkBlockNumber) }) : null,
    client.getBlock({ blockNumber: BigInt(m.deploymentBlockNumber) }),
    client.getTransactionReceipt({ hash: m.deploymentId }),
  ])
  if ((m.environment === 'local-fork' && fork?.hash !== m.forkBlockHash) ||
      (m.environment !== 'local-fork' && receipt.blockHash !== m.deploymentBlockHash) ||
      anchor.hash !== m.deploymentBlockHash || receipt.status !== 'success')
    throw new Error('The deployment block or transaction differs from the manifest.')
  await Promise.all(Object.entries(m.contracts).map(async ([name, address]) => {
    const code = await client.getCode({ address })
    if (!code || keccak256(code) !== m.codeHashes[name]) throw new Error('Bytecode ' + name + ' differs from the manifest.')
  }))
}
export type RequestState = SaleState & {
  requestId: string; receipt: Address; scene: string; sourceOwner: Address
  rawNominal: bigint; walletBalance: bigint | null; wrapperWeth: bigint; inventory: bigint
}
export type Snapshot = { requests: RequestState[]; cash: bigint; committed: bigint; free: bigint; now: bigint; alpha: AlphaSnapshot
  walletEth: bigint | null; walletWeth: bigint | null; block: bigint }
export async function readSnapshot(d: Deployment, account?: Address): Promise<Snapshot> {
  await verifyDeployment(d)
  const { client, manifest: m, abis } = d
  const block = await client.getBlock()
  const alpha = await readAlpha(d, block.number, account)
  const scenes = alpha ? alpha.slots.map(slot => ({ requestId: slot.requestId, receipt: slot.receipt, scene: 'pending' })) : m.receipts
  const read = async <T>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []): Promise<T> =>
    await client.readContract({ address, abi, functionName, args, blockNumber: block.number }) as T
  const [cash, committed, walletEth, walletWeth, requests] = await Promise.all([
    read<bigint>(m.contracts.hook, abis.hook, 'cash'), read<bigint>(m.contracts.hook, abis.hook, 'totalReserved'),
    account ? client.getBalance({ address: account, blockNumber: block.number }) : null,
    account ? read<bigint>(m.contracts.weth, abis.weth, 'balanceOf', [account]) : null,
    Promise.all(scenes.map(async scene => {
      const receipt = scene.receipt
      const code = await client.getCode({ address: receipt, blockNumber: block.number })
      const expected = '0x363d3d373d3d3d363d73' + m.contracts.implementation.slice(2).toLowerCase() + '5af43d82803e903d91602b57fd5bf3'
      if (code?.toLowerCase() !== expected) throw new Error('The receipt clone does not match the deployment.')
      const core = <T>(name: string, args: readonly unknown[] = []) => read<T>(receipt, abis.implementation, name, args)
      const [registered, boundQueue, boundWeth, id, status, bid, wrapped, closed, settled, nominal, supply, balance, wrapperWeth, inventory] = await Promise.all([
        read<boolean>(m.contracts.factory, abis.factory, 'created', [receipt]), core<Address>('queue'), core<Address>('weth'), core<bigint>('requestId'),
        read<{ amountOfStETH: bigint; owner: Address; isFinalized: boolean; isClaimed: boolean }[]>(m.contracts.queue, abis.queue, 'getWithdrawalStatus', [[BigInt(scene.requestId)]]),
        read<readonly [bigint, bigint, bigint, bigint]>(m.contracts.hook, abis.hook, 'bids', [receipt]),
        core<boolean>('wrapped'), core<boolean>('closed'), core<boolean>('settled'), core<bigint>('nominal'), core<bigint>('totalSupply'),
        account ? core<bigint>('balanceOf', [account]) : null,
        read<bigint>(m.contracts.weth, abis.weth, 'balanceOf', [receipt]),
        read<bigint>(m.contracts.poolManager, abis.poolManager, 'balanceOf', [m.contracts.hook, BigInt(receipt)]),
      ])
      if (!registered || id.toString() !== scene.requestId || boundQueue.toLowerCase() !== m.contracts.queue.toLowerCase() || boundWeth.toLowerCase() !== m.contracts.weth.toLowerCase())
        throw new Error('The receipt bindings do not match the deployment.')
      const source = status[0]
      if (!source || source.amountOfStETH <= 0n) throw new Error('The withdrawal status could not be verified.')
      if (wrapped && !closed && !settled && !source.isClaimed && source.owner.toLowerCase() !== receipt.toLowerCase())
        throw new Error('The NFT custody does not match the wrapper.')
      let nftApproved = false, receiptAllowance = 0n, permitAmount = 0n, permitExpiry = 0n
      if (account) {
        if (!wrapped && !source.isClaimed) {
          const [specific, all] = await Promise.all([
            read<Address>(m.contracts.queue, queueExtraAbi, 'getApproved', [BigInt(scene.requestId)]),
            read<boolean>(m.contracts.queue, queueExtraAbi, 'isApprovedForAll', [account, receipt]),
          ])
          nftApproved = all || specific.toLowerCase() === receipt.toLowerCase()
        }
        receiptAllowance = await core<bigint>('allowance', [account, m.contracts.permit2])
        const permit = await read<readonly [bigint, number, number]>(m.contracts.permit2, permitAbi, 'allowance', [account, receipt, m.contracts.router])
        permitAmount = permit[0]; permitExpiry = BigInt(permit[1])
      }
      return { requestId: scene.requestId, receipt, scene: scene.scene, sourceOwner: source.owner,
        price: bid[0], remaining: bid[1], cash: bid[2], until: BigInt(bid[3]), now: block.timestamp,
        finalized: source.isFinalized, claimed: source.isClaimed, closed, settled, wrapped,
        nominal: nominal || source.amountOfStETH, rawNominal: source.amountOfStETH, supply, balance: balance ?? 0n,
        walletBalance: balance, owner: Boolean(account && source.owner.toLowerCase() === account.toLowerCase()),
        nftApproved, receiptAllowance, permitAmount, permitExpiry, wrapperWeth, inventory }
    })),
  ])
  if (committed > cash) throw new Error('Reserve cash is below committed cash.')
  return { cash, committed, free: cash - committed, walletEth, walletWeth, requests, now: block.timestamp, block: block.number, alpha }
}
export type Quote = { output: bigint; gas: bigint; executionFee?: bigint; units: bigint; price: bigint; until: bigint; receipt: Address; deploymentId: Hash }
export async function quoteSale(d: Deployment, state: RequestState, units: bigint, account: Address): Promise<Quote> {
  const { contracts: c } = d.manifest
  const key = poolKey(state.receipt, c.weth, c.hook)
  const { result } = await d.client.simulateContract({ address: c.quoter, abi: quoterAbi, functionName: 'quoteExactInputSingle', account,
    args: [{ poolKey: key, zeroForOne: key.currency0.toLowerCase() === state.receipt.toLowerCase(), exactAmount: units, hookData: '0x' }] })
  let executionFee: bigint | undefined
  if (d.manifest.environment === 'base-sepolia-alpha') {
    const data = saleCalldata(state.receipt, c.weth, c.hook, units, result[0], state.until)
    executionFee = await Promise.all([d.client.estimateGas({ to: c.router, data, account }), d.client.getGasPrice()])
      .then(([gas, price]) => gas * price).catch(() => undefined)
  }
  return { output: result[0], gas: result[1], executionFee, units, price: state.price, until: state.until, receipt: state.receipt, deploymentId: d.manifest.deploymentId }
}
export type SellerAction = 'approveNft' | 'wrap' | 'approveReceipt' | 'approvePermit' | 'sell' | 'claim' | 'claimRaw' | 'redeem' | 'unwrap'
export type Action = SellerAction | AlphaAction['kind']
export type TransactionCall = { to: Address; data: Hex; value?: bigint }
export async function actionCall(d: Deployment, action: SellerAction, s: RequestState, account: Address, units: bigint, quote?: Quote): Promise<TransactionCall> {
  const c = d.manifest.contracts
  const core = (name: string, args: readonly unknown[] = []) => ({ to: s.receipt, data: encodeFunctionData({ abi: d.abis.implementation, functionName: name, args }) })
  if (action === 'approveNft') return { to: c.queue, data: encodeFunctionData({ abi: queueExtraAbi, functionName: 'approve', args: [s.receipt, BigInt(s.requestId)] }) }
  if (action === 'wrap') return core('wrap')
  if (action === 'approveReceipt') return core('approve', [c.permit2, units])
  if (action === 'approvePermit') return { to: c.permit2, data: encodeFunctionData({ abi: permitAbi, functionName: 'approve', args: [s.receipt, c.router, units, Number(s.until)] }) }
  if (action === 'sell') {
    if (!quote) throw new Error('Review and approve the quote first.')
    return { to: c.router, data: saleCalldata(s.receipt, c.weth, c.hook, units, quote.output, quote.until) }
  }
  if (action === 'redeem') return core('redeem', [units, account])
  if (action === 'unwrap') return core('unwrap', [account])
  const last = await d.client.readContract({ address: c.queue, abi: queueExtraAbi, functionName: 'getLastCheckpointIndex' })
  const hints = await d.client.readContract({ address: c.queue, abi: queueExtraAbi, functionName: 'findCheckpointHints', args: [[BigInt(s.requestId)], 1n, last] })
  if (hints.length !== 1) throw new Error('The checkpoint hint is unavailable.')
  if (action === 'claim') return core('claim', [hints[0]])
  return { to: c.queue, data: encodeFunctionData({ abi: queueExtraAbi, functionName: 'claimWithdrawals', args: [[BigInt(s.requestId)], hints] }) }
}
export function injectedWallet(d?: Deployment | null) {
  if (!walletAccessEnabled) throw new Error('Wallet access is paused for this alpha.')
  if (!window.ethereum) throw new Error('No Ethereum wallet is available in this browser.')
  return createWalletClient({ chain: chain(d?.manifest.rpcUrl), transport: custom(window.ethereum) })
}
export async function estimateClaim(d: Deployment, s: RequestState, account: Address) {
  const call = await actionCall(d, 'claim', s, account, 0n)
  const result = await d.client.call({ ...call, account })
  if (!result.data || s.supply === 0n) return null
  const proceeds = decodeFunctionResult({ abi: d.abis.implementation, functionName: 'claim', data: result.data })
  return typeof proceeds === 'bigint' ? (s.wrapperWeth + proceeds) * s.balance / s.supply : null
}
export async function verifyWalletDeployment(d: Deployment) {
  if (!window.ethereum) throw new Error('The wallet is disconnected.')
  const walletRpc = createPublicClient({ chain: d.client.chain, transport: custom(window.ethereum) })
  try { await verifyDeployment(d, walletRpc) }
  catch { throw new Error('The wallet RPC could not verify the deployment. Use ' + deploymentProfile.walletLabel + ' on your wallet and in the app.') }
}
export function sameAccount(a?: string, b?: string) { return Boolean(a && b && a.toLowerCase() === b.toLowerCase()) }
export function checksum(address: string) { return getAddress(address) }
export function isZero(address: string) { return address.toLowerCase() === ZERO }
export type PendingTransaction = { deploymentId: Hash; account: Address; receipt: Address; requestId: string; action: Action; hash?: Hash
  nonce?: number; fromBlock?: string; to?: Address; input?: Hex; units?: string; value?: string }
