import { encodeAbiParameters, encodeFunctionData, parseAbi, type Address } from 'viem'

export const poolComponents = [
  { name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' },
  { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' },
] as const
export function poolKey(receipt: Address, weth: Address, hook: Address) {
  const [currency0, currency1] = BigInt(receipt) < BigInt(weth) ? [receipt, weth] : [weth, receipt]
  return { currency0, currency1, fee: 0, tickSpacing: 1, hooks: hook }
}
export const quoterAbi = [{ type: 'function', name: 'quoteExactInputSingle', stateMutability: 'nonpayable',
  inputs: [{ name: 'params', type: 'tuple', components: [
    { name: 'poolKey', type: 'tuple', components: poolComponents }, { name: 'zeroForOne', type: 'bool' },
    { name: 'exactAmount', type: 'uint128' }, { name: 'hookData', type: 'bytes' },
  ] }], outputs: [{ name: 'amountOut', type: 'uint256' }, { name: 'gasEstimate', type: 'uint256' }],
}] as const
export const permitAbi = parseAbi([
  'function allowance(address owner,address token,address spender) view returns (uint160 amount,uint48 expiration,uint48 nonce)',
  'function approve(address token,address spender,uint160 amount,uint48 expiration)',
])
export const queueExtraAbi = parseAbi([
  'function getApproved(uint256) view returns (address)',
  'function isApprovedForAll(address,address) view returns (bool)',
  'function approve(address,uint256)',
  'function getLastCheckpointIndex() view returns (uint256)',
  'function findCheckpointHints(uint256[],uint256,uint256) view returns (uint256[])',
  'function claimWithdrawals(uint256[],uint256[])',
])
export function saleCalldata(receipt: Address, weth: Address, hook: Address, units: bigint, minimum: bigint, until: bigint) {
  if (units <= 0n || units >= 2n ** 128n || minimum <= 0n || minimum >= 2n ** 128n || until <= 1n)
    throw new Error('The router amount or deadline is invalid.')
  const key = poolKey(receipt, weth, hook)
  const swap = encodeAbiParameters([{ type: 'tuple', components: [
    { name: 'poolKey', type: 'tuple', components: poolComponents }, { name: 'zeroForOne', type: 'bool' },
    { name: 'amountIn', type: 'uint128' }, { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' },
  ] }], [{ poolKey: key, zeroForOne: key.currency0.toLowerCase() === receipt.toLowerCase(), amountIn: units, amountOutMinimum: minimum, hookData: '0x' }])
  const settle = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [receipt, units])
  const take = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [weth, minimum])
  const payload = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], ['0x060c0f', [swap, settle, take]])
  return encodeFunctionData({ abi: parseAbi(['function execute(bytes,bytes[],uint256) payable']), functionName: 'execute',
    args: ['0x10', [payload], until - 1n] })
}
