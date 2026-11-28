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
