import {readFile,mkdir,writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createPublicClient,http,parseAbi,encodeFunctionData} from 'viem'
const {chromium}=await import(process.argv[2]||'playwright')
const m=JSON.parse(await readFile('../deployments/local.json','utf8'))
const client=createPublicClient({transport:http(m.rpcUrl)})
let id=0
async function rpc(method,params=[]){
  const response=await fetch(m.rpcUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})})
  const r=await response.json();if(r.error)throw new Error(r.error.message);return r.result
}
const snapshot=await rpc('evm_snapshot')
const browser=await chromium.launch({headless:true})
const results=[],receipts=[],errors=[]
await mkdir('artifacts/tunas',{recursive:true})
let page
try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}})
  await context.exposeBinding('testRpc',(_source,method,params)=>rpc(method,params))
  await context.addInitScript(account=>{
    window.ethereum={on(){},removeListener(){},request:({method,params=[]})=>{
      if(method==='eth_accounts'||method==='eth_requestAccounts')return Promise.resolve([account])
      return window.testRpc(method,params)
    }}
  },m.roles.seller)
  page=await context.newPage();page.setDefaultTimeout(90000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('http://127.0.0.1:5173/app')
  await page.getByText('100 units',{exact:true}).first().waitFor()
  for(const kind of ['cancelled','repriced']){
    await page.getByLabel('Receipt units',{exact:true}).fill('10')
    await rpc('evm_setAutomine',[false])
    await page.getByRole('button',{name:'Setujui NFT',exact:true}).click()
    await page.getByTestId('tx-message').filter({hasText:/Transaksi dikirim/}).waitFor()
    const pending=await page.evaluate(()=>{
      const key=Object.keys(localStorage).find(key=>key.startsWith('tunas:tx:'))
      return JSON.parse(localStorage.getItem(key))
    })
    assert.equal(typeof pending.nonce,'number');assert.match(pending.fromBlock,/^\d+$/)
    const original=await rpc('eth_getTransactionByHash',[pending.hash])
    const fees=[original.gasPrice,original.maxFeePerGas,original.maxPriorityFeePerGas,await rpc('eth_gasPrice')].map(value=>BigInt(value||'0x0'))
    const highestFee=fees.reduce((a,b)=>a>b?a:b,0n)
    const gasPrice='0x'+(highestFee*10n+1000000000n).toString(16)
    // Close the old document before mining; its live observer must not resolve the replacement first.
    await page.close()
    const replacement=await rpc('eth_sendTransaction',[{
      from:m.roles.seller,to:kind==='cancelled'?m.roles.seller:pending.to,
      data:kind==='cancelled'?'0x':pending.input,value:'0x0',nonce:'0x'+pending.nonce.toString(16),
      gas:kind==='cancelled'?'0x5208':original.gas,gasPrice,
    }])
    await rpc('evm_mine');await rpc('evm_setAutomine',[true])
    assert.equal(await rpc('eth_getTransactionByHash',[pending.hash]),null)
    page=await context.newPage();page.setDefaultTimeout(90000);page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:5173/app')
    await page.getByTestId('tx-message').filter({hasText:/Ada transaksi tersimpan/}).waitFor()
    await page.getByRole('button',{name:'Periksa hash tersimpan',exact:true}).click()
    await page.getByTestId('tx-message').filter({hasText:kind==='cancelled'?/Transaksi dibatalkan di wallet/:/Setujui NFT terkonfirmasi/}).waitFor()
    receipts.push(await rpc('eth_getTransactionReceipt',[replacement]))
    results.push(`Dropped original + mined ${kind} + reload resolves correct replacement receipt PASS`)
  }
  const historical=m.receipts.find(item=>item.scene==='historical')
  const abi=parseAbi(['function balanceOf(address) view returns(uint256)','function transfer(address,uint256) returns(bool)'])
  const capitalUnits=await client.readContract({address:historical.receipt,abi,functionName:'balanceOf',args:[m.roles.capitalOwner]})
  const gather=await rpc('eth_sendTransaction',[{from:m.roles.capitalOwner,to:historical.receipt,
    data:encodeFunctionData({abi,functionName:'transfer',args:[m.roles.seller,capitalUnits]})}])
  receipts.push(await rpc('eth_getTransactionReceipt',[gather]))
  await page.getByRole('link',{name:'Hak tersisa',exact:true}).click()
  await page.getByRole('button',{name:'Perbarui data',exact:true}).click()
  await page.getByRole('button',{name:'Kembalikan NFT',exact:true}).waitFor()
  page.once('dialog',dialog=>dialog.accept())
  await page.getByRole('button',{name:'Kembalikan NFT',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Kembalikan NFT terkonfirmasi/}).waitFor()
  const unwrapHash=await page.getByTestId('tx-hash').innerText()
  receipts.push(await rpc('eth_getTransactionReceipt',[unwrapHash]))
  const actualWrapped=await client.readContract({address:historical.receipt,abi:parseAbi(['function wrapped() view returns(bool)']),functionName:'wrapped'})
  const actualClosed=await client.readContract({address:historical.receipt,abi:parseAbi(['function closed() view returns(bool)']),functionName:'closed'})
  assert.equal(actualWrapped,true);assert.equal(actualClosed,true)
  await page.getByRole('button',{name:'Klaim ETH langsung',exact:true}).waitFor()
  const before=await client.getBalance({address:m.roles.seller})
  await page.getByRole('button',{name:'Klaim ETH langsung',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Klaim ETH langsung terkonfirmasi/}).waitFor()
  const claimHash=await page.getByTestId('tx-hash').innerText()
  const claimReceipt=await client.getTransactionReceipt({hash:claimHash})
  const after=await client.getBalance({address:m.roles.seller})
  assert.equal(after-before+claimReceipt.gasUsed*claimReceipt.effectiveGasPrice,BigInt(historical.claimableWei))
  receipts.push(await rpc('eth_getTransactionReceipt',[claimHash]))
  results.push('All-holder unwrap leaves wrapped=true/closed=true, then owner directly claims full canonical ETH payout PASS')
  assert.deepEqual(errors,[])
  await page.screenshot({path:'artifacts/tunas/raw-claim-after-unwrap.png',fullPage:true,style:'nextjs-portal{visibility:hidden}'})
  console.log(results.join('\n'))
}catch(error){
  if(page&&!page.isClosed()){console.log((await page.locator('body').innerText()).slice(-6000));await page.screenshot({path:'artifacts/tunas/recovery-failure.png',fullPage:true})}
  throw error
}finally{
  await writeFile('artifacts/tunas/recovery.json',JSON.stringify({results,receipts,errors},null,2)+'\n')
  await browser.close();await rpc('evm_revert',[snapshot]);await rpc('anvil_dropAllTransactions');await rpc('evm_setAutomine',[true])
}
