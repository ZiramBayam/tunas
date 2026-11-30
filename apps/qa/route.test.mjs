import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeAbiParameters, decodeFunctionData, parseAbi } from 'viem'
import { saleCalldata, poolKey } from '../src/lib/tunas/route.ts'
const receipt='0x0000000000000000000000000000000000000010'
const weth='0x0000000000000000000000000000000000000020'
const hook='0x0000000000000000000000000000000000000030'
test('Router uses V4_SWAP, explicit single pool, settle/take amounts and until-1 deadline',()=>{
  const data=saleCalldata(receipt,weth,hook,10n,9n,100n)
  const decoded=decodeFunctionData({abi:parseAbi(['function execute(bytes,bytes[],uint256) payable']),data})
  assert.equal(decoded.args[0],'0x10')
  assert.equal(decoded.args[2],99n)
  const [actions,params]=decodeAbiParameters([{type:'bytes'},{type:'bytes[]'}],decoded.args[1][0])
  assert.equal(actions,'0x060c0f')
  assert.deepEqual(decodeAbiParameters([{type:'address'},{type:'uint256'}],params[1]),[receipt,10n])
  assert.deepEqual(decodeAbiParameters([{type:'address'},{type:'uint256'}],params[2]),[weth,9n])
  assert.equal(poolKey(receipt,weth,hook).currency0,receipt)
  assert.equal(poolKey(weth,receipt,hook).currency0,receipt)
  assert.throws(()=>saleCalldata(receipt,weth,hook,2n**128n,9n,100n))
})

test('a payout counts only WETH sent by the expected contract to the connected wallet', async () => {
  const { walletWethPayment } = await import('../src/lib/tunas/payout.ts')
  const { encodeEventTopics, encodeAbiParameters, parseAbi } = await import('viem')
  const weth = '0x' + '11'.repeat(20)
  const wrapper = '0x' + '22'.repeat(20)
  const seller = '0x' + '33'.repeat(20)
  const visitor = '0x' + '44'.repeat(20)
  const abi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
  const transfer = (address, from, to, value) => ({
    address, topics: encodeEventTopics({ abi, eventName: 'Transfer', args: { from, to } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  })
  const logs = [transfer(weth, wrapper, seller, 950000000000000n), transfer(weth, visitor, seller, 7n),
    transfer(visitor, wrapper, seller, 8n)]
  assert.equal(walletWethPayment(logs, weth, wrapper, seller), 950000000000000n)
  assert.equal(walletWethPayment(logs, weth, wrapper, visitor), null)
})
