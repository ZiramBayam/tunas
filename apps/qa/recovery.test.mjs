import {test} from 'node:test'
import assert from 'node:assert/strict'
test('dropped original hash recovers an already-mined replacement by sender and nonce',async()=>{
  const {locateTransaction}=await import('../src/lib/tunas/recovery.ts')
  assert.equal(typeof locateTransaction,'function')
  const account='0x1111111111111111111111111111111111111111'
  const target='0x2222222222222222222222222222222222222222'
  const hash='0x'+'11'.repeat(32), replacement='0x'+'22'.repeat(32)
  const pending={account,hash,nonce:7,fromBlock:'100',to:target,input:'0x1234'}
  const candidate={from:account,to:target,nonce:7,input:'0x1234',value:0n,hash:replacement}
  const node={getTransaction:async()=>{throw new Error('not found')},getTransactionCount:async()=>8,
    getBlockNumber:async()=>102n,getBlock:async()=>({transactions:[{...candidate,nonce:8},candidate]})}
  assert.deepEqual(await locateTransaction(node,pending),{hash:replacement,reason:'repriced'})
  node.getBlock=async()=>({transactions:[{...candidate,to:account,input:'0x',value:0n}]})
  assert.deepEqual(await locateTransaction(node,pending),{hash:replacement,reason:'cancelled'})
  node.getBlock=async()=>({transactions:[{...candidate,input:'0xabcd'}]})
  assert.deepEqual(await locateTransaction(node,pending),{hash:replacement,reason:'replaced'})
  node.getTransactionCount=async()=>7
  assert.deepEqual(await locateTransaction(node,pending),{hash,reason:null})
})

test('an intent with a lost wallet response stays unconfirmed until a matching transaction is found', async () => {
  const { locateTransaction } = await import('../src/lib/tunas/recovery.ts')
  const account = '0x' + '11'.repeat(20)
  const target = '0x' + '22'.repeat(20)
  const hash = '0x' + '42'.repeat(32)
  const pending = { account, nonce: 7, fromBlock: '100', to: target, input: '0x1234' }
  const node = {
    getTransaction: async () => { throw new Error('not found') },
    getTransactionCount: async () => 7,
    getBlockNumber: async () => 100n,
    getBlock: async () => ({ transactions: [{ from: account, to: target, nonce: 7, hash, input: '0x1234', value: 0n }] }),
  }
  assert.equal(await locateTransaction(node, pending), null)
  node.getTransactionCount = async () => 8
  assert.deepEqual(await locateTransaction(node, pending), { hash, reason: 'repriced' })
})

test('a payable intent matches a replacement with the same funding amount', async () => {
  const { replacementReason } = await import('../src/lib/tunas/recovery.ts')
  const account = '0x' + '11'.repeat(20)
  const to = '0x' + '22'.repeat(20)
  const pending = { account, to, input: '0x1234', value: '1900000000000000' }
  const tx = { from: account, to, input: pending.input, value: BigInt(pending.value) }
  assert.equal(replacementReason(pending, tx), 'repriced')
  assert.equal(replacementReason(pending, { ...tx, value: 0n }), 'replaced')
})
