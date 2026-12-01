import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseAmount, bidEstimate, salePreview, rights, bidIssue, nextSaleStep, validateManifest } from '../src/lib/tunas/domain.ts'
import { configuredEnvironment, deploymentProfiles } from '../src/lib/tunas/domain.ts'
const U = 10n ** 18n

test('alpha has a separate Base Sepolia deployment profile', () => {
  const alpha = configuredEnvironment('base-sepolia-alpha')
  assert.equal(deploymentProfiles[alpha].chainId, 84532)
  assert.equal(deploymentProfiles[alpha].directory, 'base-sepolia-alpha/')
})
const offer = { price: 995n*U/1000n, remaining: 20n*U, cash: 199n*U/10n, until: 101n,
  now: 100n, finalized: false, claimed: false, closed: false, settled: false, wrapped: false,
  nominal: 100n*U, supply: 0n, balance: 0n, owner: true, nftApproved: false,
  receiptAllowance: 0n, permitAmount: 0n, permitExpiry: 0n }

test('receipt parsing keeps 18 decimals and rejects scientific, signed and over-uint256 values',()=>{
  assert.equal(parseAmount('10,000000000000000001'),10n*U+1n)
  for(const v of ['','-1','1e3','1.2.3','0.0000000000000000001','9'.repeat(79)]) assert.equal(parseAmount(v),null)
})
test('sell preview floors output, enforces capacity and wallet balance',()=>{
  assert.equal(salePreview(offer,10n*U).output,995n*U/100n)
  assert.throws(()=>salePreview(offer,21n*U),/bid capacity/)
  assert.throws(()=>salePreview({...offer,wrapped:true,balance:5n*U},10n*U),/receipt balance/)
  assert.throws(()=>salePreview(offer,0n),/receipt amount/i)
})
test('a visitor can estimate a funded bid before connecting without bypassing ownership checks', () => {
  const publicBid = { ...offer, wrapped: true, owner: false, balance: 0n }
  assert.equal(bidEstimate(publicBid, 10n * U), 995n * U / 100n)
  assert.throws(() => salePreview(publicBid, 10n * U), /receipt balance/)
  assert.throws(() => bidEstimate({ ...publicBid, now: publicBid.until }, U), /expired/)
})
test('terminal and exactly expired source never has executable bid',()=>{
  assert.equal(bidIssue(offer),null)
  for(const change of [{finalized:true},{claimed:true},{closed:true},{settled:true},{until:100n},{cash:0n},{remaining:0n}])
    assert.ok(bidIssue({...offer,...change}))
})
test('a request without a bid displays as unfunded and a past bid as expired',()=>{
  assert.match(bidIssue({...offer,price:0n,remaining:0n,cash:0n,until:0n}),/no funded bid/i)
  assert.match(bidIssue({...offer,until:offer.now}),/expired/i)
})
test('original rights use issuance denominator after reserve burn; zero supply and zero payout valid',()=>{
  assert.deepEqual(rights(90n*U,100n*U,90n*U,9n*U,true),{originalBps:9000n,redeemable:9n*U})
  assert.equal(rights(0n,100n*U,0n,0n,true).redeemable,0n)
  assert.equal(rights(90n,100n,100n,0n,true).redeemable,0n)
  assert.equal(rights(90n,100n,100n,0n,false).redeemable,null)
})
test('approvals skip when sufficient, expired Permit2 requires approval, quote follows custody',()=>{
  assert.equal(nextSaleStep(offer,10n*U,false),'approveNft')
  assert.equal(nextSaleStep({...offer,nftApproved:true},10n*U,false),'wrap')
  const wrapped={...offer,wrapped:true,balance:100n*U}
  assert.equal(nextSaleStep(wrapped,10n*U,false),'approveReceipt')
  assert.equal(nextSaleStep({...wrapped,receiptAllowance:10n*U},10n*U,false),'approvePermit')
  const ready={...wrapped,receiptAllowance:10n*U,permitAmount:10n*U,permitExpiry:101n}
  assert.equal(nextSaleStep(ready,10n*U,false),'quote')
  assert.equal(nextSaleStep(ready,10n*U,true),'sell')
  assert.equal(nextSaleStep({...ready,permitExpiry:100n},10n*U,true),'approvePermit')
  assert.equal(nextSaleStep({...offer,owner:false},10n*U,false),null)
})
test('manifest rejects remote RPC and wrong network before exposing a write path',()=>{
  for(const value of [{},{schemaVersion:1,environment:'mainnet'},{schemaVersion:1,environment:'local-fork',chainId:1}])
    assert.throws(()=>validateManifest(value))
})
test('valid deployment ABI names may contain digits, but remote URLs and traversal are rejected',()=>{
  const hash='0x'+'11'.repeat(32), address='0x'+'11'.repeat(20)
  const names=['queue','weth','hook','factory','implementation','poolManager','quoter','router','permit2']
  const m={schemaVersion:1,environment:'local-fork',chainId:31337,upstreamChainId:1,
    forkBlockNumber:'26426211',forkBlockHash:hash,deploymentId:hash,deploymentBlockNumber:'26426212',deploymentBlockHash:hash,
    rpcUrl:'http://127.0.0.1:8545',contracts:Object.fromEntries(names.map(n=>[n,address])),
    codeHashes:Object.fromEntries(names.map(n=>[n,hash])),receipts:[],
    build:{abis:{poolManager:{file:'abi/IV4PoolManager.'+hash.slice(2)+'.json',sha256:hash.slice(2)}}}}
  assert.equal(validateManifest(m),m)
  assert.throws(()=>validateManifest({...m,rpcUrl:'https://mainnet.example.com'}))
  assert.throws(()=>validateManifest({...m,chainId:1}))
  assert.throws(()=>validateManifest({...m,build:{abis:{x:{file:'../.env',sha256:hash.slice(2)}}}}))
})
test('raw finalized claim remains available after unwrap permanently closes the old wrapper',async()=>{
  const {canClaimRaw}=await import('../src/lib/tunas/domain.ts')
  assert.equal(typeof canClaimRaw,'function')
  const raw={...offer,owner:true,finalized:true}
  assert.equal(canClaimRaw(raw),true)
  assert.equal(canClaimRaw({...raw,wrapped:true,closed:true}),true)
  assert.equal(canClaimRaw({...raw,wrapped:true,closed:false}),false)
  assert.equal(canClaimRaw({...raw,claimed:true}),false)
  assert.equal(canClaimRaw({...raw,owner:false}),false)
  assert.equal(canClaimRaw({...raw,finalized:false}),false)
})

test('Base Sepolia requires its own profile, public RPC and ABI paths',()=>{
  const hash='0x'+'22'.repeat(32), address='0x'+'22'.repeat(20)
  const names=['queue','weth','hook','factory','implementation','poolManager','quoter','router','permit2']
  const m={schemaVersion:1,environment:'base-sepolia',chainId:84532,
    deploymentId:hash,deploymentBlockNumber:'123',deploymentBlockHash:hash,
    rpcUrl:'https://sepolia.base.org',contracts:Object.fromEntries(names.map(n=>[n,address])),
    codeHashes:Object.fromEntries(names.map(n=>[n,hash])),
    receipts:[{scene:'pending',requestId:'1',receipt:address}],
    build:{abis:{poolManager:{file:'base-sepolia/abi/IV4PoolManager.'+hash.slice(2)+'.json',sha256:hash.slice(2)}}}}
  assert.equal(validateManifest(m,'base-sepolia'),m)
  assert.throws(()=>validateManifest(m,'local-fork'))
  assert.throws(()=>validateManifest({...m,chainId:8453},'base-sepolia'))
  assert.throws(()=>validateManifest({...m,rpcUrl:'https://sepolia.base.org@localhost'},'base-sepolia'))
  assert.throws(()=>validateManifest({...m,build:{abis:{mock:{...m.build.abis.poolManager,file:m.build.abis.poolManager.file.replace('base-sepolia/','')}}}},'base-sepolia'))
})
