export const UNIT = 10n ** 18n
export const ZERO = '0x0000000000000000000000000000000000000000'
export type SaleState = {
  price: bigint; remaining: bigint; cash: bigint; until: bigint; now: bigint
  finalized: boolean; claimed: boolean; closed: boolean; settled: boolean; wrapped: boolean
  nominal: bigint; supply: bigint; balance: bigint; owner: boolean; nftApproved: boolean
  receiptAllowance: bigint; permitAmount: bigint; permitExpiry: bigint
}
export type SaleStep = 'approveNft' | 'wrap' | 'approveReceipt' | 'approvePermit' | 'quote' | 'sell'
export function canClaimRaw(s: Pick<SaleState, 'wrapped' | 'closed' | 'owner' | 'finalized' | 'claimed'>) {
  return (!s.wrapped || s.closed) && s.owner && s.finalized && !s.claimed
}
export function parseAmount(value: string): bigint | null {
  if (!/^\d+(?:[.,]\d{0,18})?$/.test(value) || value.length > 100) return null
  const [whole, fraction = ''] = value.replace(',', '.').split('.')
  const result = BigInt(whole) * UNIT + BigInt(fraction.padEnd(18, '0'))
  return result <= 2n ** 256n - 1n ? result : null
}
export function formatAmount(value: bigint, precision = 6) {
  const negative = value < 0n
  const abs = negative ? -value : value
  const fraction = (abs % UNIT).toString().padStart(18, '0').slice(0, precision).replace(/0+$/, '')
  return (negative ? '-' : '') + (abs / UNIT).toString() + (fraction ? '.' + fraction : '')
}
export function bidIssue(s: SaleState): string | null {
  if (s.claimed || s.settled) return 'This request has been claimed. Check your redeemable balance.'
  if (s.finalized) return 'This request is ready to claim.'
  if (s.closed) return 'The wrapper is permanently closed.'
  const unfunded = 'This request has no funded bid.'
  if (s.until === 0n) return unfunded
  if (s.until <= s.now) return 'The bid has expired.'
  if (s.remaining <= 0n) return 'The bid has no remaining capacity.'
  if (s.price <= 0n || s.price > UNIT || s.cash < (s.remaining * s.price + UNIT - 1n) / UNIT)
    return unfunded
  return null
}
function saleOutput(s: SaleState, units: bigint, verifyBalance: boolean) {
  if (units <= 0n || units > s.nominal || units >= 2n ** 128n) throw new Error('Enter a valid receipt amount.')
  if (units > s.remaining) throw new Error('The amount exceeds bid capacity.')
  if (verifyBalance && s.wrapped && units > s.balance) throw new Error('The amount exceeds your receipt balance.')
  if (s.price <= 0n || s.price > UNIT) throw new Error('The bid price is invalid.')
  const output = units * s.price / UNIT
  if (output <= 0n) throw new Error('The amount is too small to return WETH.')
  return output
}
export function bidEstimate(s: SaleState, units: bigint) {
  const issue = bidIssue(s)
  if (issue) throw new Error(issue)
  return saleOutput(s, units, false)
}
export function salePreview(s: SaleState, units: bigint) {
  const output = saleOutput(s, units, true)
  return { output, discount: units - output, retained: (s.wrapped ? s.balance : s.nominal) - units,
    soldBps: units * 10000n / s.nominal }
}
export function rights(balance: bigint, nominal: bigint, supply: bigint, weth: bigint, settled: boolean) {
  return { originalBps: nominal > 0n ? balance * 10000n / nominal : 0n,
    redeemable: settled ? (supply > 0n ? weth * balance / supply : 0n) : null }
}
export function nextSaleStep(s: SaleState, units: bigint, quoted: boolean): SaleStep | null {
  if (bidIssue(s)) return null
  try { salePreview(s, units) } catch { return null }
  if (!s.wrapped) return s.owner ? (s.nftApproved ? 'wrap' : 'approveNft') : null
  if (s.receiptAllowance < units) return 'approveReceipt'
  if (s.permitAmount < units || s.permitExpiry <= s.now) return 'approvePermit'
  return quoted ? 'sell' : 'quote'
}
export const deploymentProfiles = {
  'local-fork': { chainId: 31337, label: 'Local Ethereum fork', walletLabel: 'the local Ethereum fork', switchLabel: 'local Ethereum fork',
    directory: '', manifest: 'local.json', explorer: null },
  'base-sepolia': { chainId: 84532, label: 'Sepolia Demo', walletLabel: 'Base Sepolia', switchLabel: 'Base Sepolia',
    directory: 'base-sepolia/', manifest: 'manifest.json', explorer: 'https://sepolia.basescan.org' },
  'base-sepolia-alpha': { chainId: 84532, label: 'Base Sepolia Alpha', walletLabel: 'Base Sepolia', switchLabel: 'Base Sepolia',
    directory: 'base-sepolia-alpha/', manifest: 'manifest.json', explorer: 'https://sepolia.basescan.org' },
} as const
export type DeploymentEnvironment = keyof typeof deploymentProfiles
export const BASE_SEPOLIA_RPC = 'https://sepolia.base.org'
export const deploymentAbiFile = /^abi\/[A-Za-z][A-Za-z0-9]*\.[a-f0-9]{64}\.json$/
export function configuredEnvironment(value: string | undefined): DeploymentEnvironment {
  if (!value || value === 'local-fork') return 'local-fork'
  if (value === 'base-sepolia' || value === 'base-sepolia-alpha') return value
  throw new Error('NEXT_PUBLIC_TUNAS_DEPLOYMENT is invalid.')
}

type Manifest = {
  schemaVersion: number; chainId: number; deploymentId: `0x${string}`
  deploymentBlockNumber: string; deploymentBlockHash: `0x${string}`; rpcUrl: string
  contracts: Record<string, `0x${string}`>; codeHashes: Record<string, `0x${string}`>
  roles?: { curator: `0x${string}`; capitalOwner: `0x${string}` }
  receipts: { scene: string; requestId: string; receipt: `0x${string}` }[]
  build: { abis: Record<string, { file: string; sha256: string }> }
  transactions?: Record<string, { hash: string; blockNumber: string; gasUsed: string; status: number }>
  payoutHashes?: `0x${string}`[]
} & ({ environment: 'local-fork'; upstreamChainId: number; forkBlockNumber: string; forkBlockHash: `0x${string}` }
  | { environment: 'base-sepolia' | 'base-sepolia-alpha' })
export function validateManifest(value: unknown, environment: DeploymentEnvironment = 'local-fork'): Manifest {
  const m = value as Manifest
  const profile = deploymentProfiles[environment]
  const address = /^0x[\da-fA-F]{40}$/
  const hash = /^0x[\da-fA-F]{64}$/
  if (!m || m.schemaVersion !== 1 || m.environment !== environment || m.chainId !== profile.chainId ||
      !hash.test(m.deploymentId) || !hash.test(m.deploymentBlockHash) || !/^\d+$/.test(m.deploymentBlockNumber) ||
      !Array.isArray(m.receipts) || !m.build?.abis)
    throw new Error('The manifest does not match ' + profile.walletLabel + '.')
  if (m.environment === 'local-fork' && (m.upstreamChainId !== 1 || m.forkBlockNumber !== '26426211' ||
      !hash.test(m.forkBlockHash) || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(m.rpcUrl)))
    throw new Error('The manifest does not match the local Ethereum fork.')
  if (m.environment !== 'local-fork' && m.rpcUrl !== BASE_SEPOLIA_RPC)
    throw new Error('The Base Sepolia RPC in the manifest is invalid.')
  for (const name of ['queue', 'weth', 'hook', 'factory', 'implementation', 'poolManager', 'quoter', 'router', 'permit2']) {
    if (!address.test(m.contracts?.[name]) || !hash.test(m.codeHashes?.[name])) throw new Error('The contract identity is invalid.')
  }
  if (environment === 'base-sepolia-alpha' && (!address.test(m.contracts.inventory) || !hash.test(m.codeHashes.inventory) ||
      !m.build.abis.inventory || !address.test(m.roles?.curator ?? '') || !address.test(m.roles?.capitalOwner ?? '')))
    throw new Error('The alpha inventory deployment is invalid.')
  for (const item of m.receipts) if (!address.test(item.receipt) || !/^\d+$/.test(item.requestId)) throw new Error('The receipt manifest is invalid.')
  if (m.payoutHashes !== undefined && (!Array.isArray(m.payoutHashes) || m.payoutHashes.length > 20 ||
      m.payoutHashes.some(item => typeof item !== 'string' || !hash.test(item)))) throw new Error('The payout history manifest is invalid.')
  for (const entry of Object.values(m.build.abis)) if (!entry.file.startsWith(profile.directory) ||
      !deploymentAbiFile.test(entry.file.slice(profile.directory.length)) ||
      !/^[a-f0-9]{64}$/.test(entry.sha256) || !entry.file.endsWith('.' + entry.sha256 + '.json')) throw new Error('The manifest ABI entry is invalid.')
  return m
}
