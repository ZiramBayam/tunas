import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createPublicClient, encodeFunctionData, http, parseAbi, parseEventLogs, toHex } from 'viem'

const [url] = process.argv.slice(2)
assert.match(url ?? '', /^http:\/\/127\.0\.0\.1:\d{1,5}$/, 'Pass a loopback Anvil RPC URL')
const publicSale = '0x2ac89ea895a3e860126e6d013379c6cdce8e248cb8082741a2e741a6fc5cda35'
const saleBlock = 65427182n
const saleBlockHash = '0x0b47af3fbe985e0f95c327256cc4468180d4f494e2a394fb82db69387fbe88c8'
const manifest = JSON.parse(await readFile(new URL('../../deployments/base-sepolia/manifest.json', import.meta.url)))
const { queue, hook, weth, poolManager } = manifest.contracts
const { capitalOwner, seller } = manifest.roles
const { requestId, receipt } = manifest.receipts.find(item => item.scene === 'pending')
assert.equal(requestId, '1')

const rpc = createPublicClient({ transport: http(url) })
const request = (method, params = []) => rpc.request({ method, params })
const node = await request('anvil_nodeInfo')
assert.match(node.forkConfig.forkUrl, /^https:\/\/sepolia\.base\.org\/?$/)
assert.equal(await rpc.getChainId(), 84532)
assert.equal(await rpc.getBlockNumber(), saleBlock)
assert.equal((await rpc.getBlock({ blockNumber: saleBlock })).hash, saleBlockHash)
assert.equal((await rpc.getTransactionReceipt({ hash: manifest.deploymentId })).blockHash, manifest.deploymentBlockHash)

const abi = parseAbi([
  'event BidFilled(address indexed receipt, uint256 units, uint256 wethOutput)',
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function balanceOf(address) view returns (uint256)',
  'function balanceOf(address,uint256) view returns (uint256)',
  'function bids(address) view returns (uint256 price, uint256 remaining, uint256 cash, uint64 until)',
  'function cash() view returns (uint256)',
  'function claim(uint256)',
  'function finalize(uint256) payable',
  'function getLastCheckpointIndex() view returns (uint256)',
  'function pending() view returns (bool)',
  'function recycle(address,uint256)',
  'function redeem(uint256,address)',
  'function release(address)',
  'function totalSupply() view returns (uint256)',
])
const read = (address, functionName, ...args) => rpc.readContract({ address, abi, functionName, args })
const tx = async (from, to, functionName, args, value = 0n) => {
  const data = encodeFunctionData({ abi, functionName, args })
  const hash = await request('eth_sendTransaction', [{ from, to, data, value: toHex(value), gas: toHex(1500000n) }])
  assert.equal((await rpc.waitForTransactionReceipt({ hash })).status, 'success', functionName)
  return hash
}
const sale = await rpc.getTransactionReceipt({ hash: publicSale })
assert.equal(sale.status, 'success')
assert.equal(sale.blockHash, saleBlockHash)
const [fill] = parseEventLogs({ abi, eventName: 'BidFilled', logs: sale.logs.filter(log => log.address.toLowerCase() === hook.toLowerCase()) })
assert.equal(fill.args.receipt.toLowerCase(), receipt.toLowerCase())
assert.equal(fill.args.units, 400000000000000n)
assert.equal(fill.args.wethOutput, 398000000000000n)
const swaps = parseEventLogs({ abi, eventName: 'Swap', logs: sale.logs.filter(log => log.address.toLowerCase() === poolManager.toLowerCase()) })
assert.ok(swaps.some(event => event.args.sender.toLowerCase() === manifest.contracts.router.toLowerCase()), 'PoolManager received the swap from Universal Router')
const transfers = parseEventLogs({ abi, eventName: 'Transfer', logs: sale.logs.filter(log => log.address.toLowerCase() === weth.toLowerCase()) })
assert.ok(transfers.some(event => event.args.to.toLowerCase() === seller.toLowerCase() && event.args.value === fill.args.wethOutput), 'Seller received the WETH quoted by the hook')

const retained = await read(receipt, 'balanceOf', seller)
const inventory = await read(poolManager, 'balanceOf', hook, BigInt(receipt))
const [, capacity, committed] = await read(hook, 'bids', receipt)
assert.equal(retained, 1600000000000000n)
assert.equal(inventory, fill.args.units)
assert.equal(capacity, 600000000000000n)
assert.equal(committed, 597000000000000n)
assert.equal(await read(receipt, 'pending'), true)
const initialSellerWeth = await read(weth, 'balanceOf', seller)
const initialReserveWeth = await read(hook, 'cash')
const payout = 1900000000000000n
const snapshot = await request('evm_snapshot')
const accounts = [...new Set([capitalOwner, seller])]
try {
  for (const account of accounts) {
    await request('anvil_impersonateAccount', [account])
    await request('anvil_setBalance', [account, toHex(10n ** 18n)])
  }
  const finalize = await tx(capitalOwner, queue, 'finalize', [BigInt(requestId)], payout)
  const checkpoint = await read(queue, 'getLastCheckpointIndex')
  const claim = await tx(seller, receipt, 'claim', [checkpoint])
  assert.equal(await read(weth, 'balanceOf', receipt), payout)
  const redeem = await tx(seller, receipt, 'redeem', [retained, seller])
  const sellerPayout = await read(weth, 'balanceOf', seller) - initialSellerWeth
  assert.equal(sellerPayout, 1520000000000000n)
  assert.equal(await read(receipt, 'balanceOf', seller), 0n)
  const release = await tx(capitalOwner, hook, 'release', [receipt])
  assert.deepEqual((await read(hook, 'bids', receipt)).slice(1, 3), [0n, 0n])
  const recycle = await tx(capitalOwner, hook, 'recycle', [receipt, inventory])
  const reservePayout = await read(hook, 'cash') - initialReserveWeth
  assert.equal(reservePayout, 380000000000000n)
  assert.equal(sellerPayout + reservePayout, payout)
  assert.equal(await read(receipt, 'totalSupply'), 0n)
  assert.equal(await read(weth, 'balanceOf', receipt), 0n)
  assert.equal(await read(poolManager, 'balanceOf', hook, BigInt(receipt)), 0n)
  console.log(JSON.stringify({
    source: 'Anvil fork of Base Sepolia with local mock finalization',
    publicSale, saleBlock, saleBlockHash, requestId, receipt,
    sale: { units: fill.args.units, paidWeth: fill.args.wethOutput, retained, capacity, committed },
    settlement: { payout, sellerPayout, reservePayout, reserveSpreadBeforeGas: reservePayout - fill.args.wethOutput },
    localTransactions: { finalize, claim, redeem, release, recycle },
  }, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2))
} finally {
  for (const account of accounts) await request('anvil_stopImpersonatingAccount', [account])
  assert.equal(await request('evm_revert', [snapshot]), true)
}
