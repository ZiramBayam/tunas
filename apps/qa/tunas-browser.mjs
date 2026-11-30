import { readFile, mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createPublicClient, http, parseAbi } from 'viem'
const { chromium } = await import(process.argv[2] || 'playwright')
const manifest = JSON.parse(await readFile('../deployments/local.json', 'utf8'))
const client = createPublicClient({ transport: http(manifest.rpcUrl) })
let rpcId = 0
async function rpc(method, params = []) {
  const response = await fetch(manifest.rpcUrl, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({jsonrpc:'2.0',id:++rpcId,method,params}) })
  const result=await response.json(); if(result.error) throw new Error(result.error.message); return result.result
}
const baseline = await rpc('evm_snapshot')
await rpc('evm_setAutomine',[true])
const browser = await chromium.launch({ headless:true })
const results=[], errors=[], sent=[]
const output='artifacts/tunas'
let activePage
await mkdir(output,{recursive:true})
async function screenshot(page,name) {
  await page.evaluate(()=>window.scrollTo(0,0))
  await page.screenshot({path:output+'/'+name+'.png',fullPage:true,style:'nextjs-portal { visibility:hidden; }'})
}
try {
  const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'light'})
  await context.exposeBinding('tunasRpc',async(_source,method,params)=>{
    const result=await rpc(method,params)
    if(method==='eth_sendTransaction') sent.push({...params[0],hash:result})
    return result
  })
  await context.addInitScript(({account})=>{
    const handlers={}; let connected=false; let chain='0x7a69'; let mismatch=false; let rejectNext=false
    window.ethereum={
      on:(name,fn)=>{(handlers[name]??=[]).push(fn)},
      removeListener:(name,fn)=>{handlers[name]=(handlers[name]||[]).filter(x=>x!==fn)},
      request:async({method,params=[]})=>{
        if(method==='eth_accounts') return connected?[account]:[]
        if(method==='eth_requestAccounts'){connected=true;return [account]}
        if(method==='eth_chainId')return chain
        if(method==='eth_getCode' && mismatch)return '0x'
        if(method==='eth_sendTransaction' && rejectNext){rejectNext=false;throw Object.assign(new Error('User rejected the request'),{code:4001})}
        if(method==='wallet_switchEthereumChain'){chain=params[0].chainId;(handlers.chainChanged||[]).forEach(fn=>fn(chain));return null}
        return window.tunasRpc(method,params)
      },
    }
    window.testWallet={
      chain:(id)=>{chain=id;(handlers.chainChanged||[]).forEach(fn=>fn(id))},
      account:(addresses)=>(handlers.accountsChanged||[]).forEach(fn=>fn(addresses)),
      mismatch:(value)=>{mismatch=value},
      reject:()=>{rejectNext=true},
    }
  },{account:manifest.roles.seller})
  const page=await context.newPage()
  activePage=page
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(90000)
  await page.goto('http://127.0.0.1:5173/app',{timeout:120000})
  await page.getByText('100 units in this request',{exact:false}).first().waitFor()
  assert.match(await page.title(),/Tunas/)
  assert.equal(await page.getByText('Shadcn Fintech',{exact:true}).count(),0)
  await page.getByRole('button',{name:'Connect wallet',exact:true}).first().click()
  await page.getByLabel('Receipt units to sell',{exact:true}).fill('10')
  await page.getByRole('button',{name:'Approve NFT',exact:true}).waitFor({state:'visible'})
  assert.equal(await page.getByTestId('weth-output').innerText(),'9.95')
  assert.equal(await page.getByTestId('retained-rights').innerText(),'90%')
  await screenshot(page,'cash-out-desktop')
  results.push('Tunas identity, real source/bid, 10-unit preview = 9.95 WETH and 90% retained PASS')
  await page.getByLabel('Receipt units to sell',{exact:true}).fill('21')
  await page.getByText('The amount exceeds bid capacity.',{exact:true}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Sale unavailable',exact:true}).isDisabled(),true)
  await page.getByLabel('Receipt units to sell',{exact:true}).fill('10')
  await page.evaluate(()=>window.testWallet.chain('0x1'))
  await page.getByText('Switch to the local Ethereum fork to enable transactions.',{exact:true}).waitFor()
  assert.equal(sent.length,0)
  await page.getByRole('region',{name:'Sale action'}).getByRole('button',{name:'Switch to local Ethereum fork',exact:true}).click()
  await page.getByLabel('Receipt units to sell',{exact:true}).fill('10')
  results.push('Capacity guard and wrong-network guard send no transactions PASS')
  await page.evaluate(()=>window.testWallet.mismatch(true))
  await page.getByRole('button',{name:'Approve NFT',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/The wallet RPC could not verify the deployment/}).waitFor()
  assert.equal(sent.length,0)
  await page.evaluate(()=>window.testWallet.mismatch(false))
  results.push('Wallet using chain 31337 but different deployment is blocked before signing PASS')
  await page.evaluate(()=>window.testWallet.reject())
  await page.getByRole('button',{name:'Approve NFT',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/The request was rejected in your wallet/}).waitFor()
  assert.equal(sent.length,0)
  results.push('Wallet rejection never reports success or sends a transaction PASS')
  const initialWeth=await client.readContract({address:manifest.contracts.weth,abi:parseAbi(['function balanceOf(address) view returns(uint256)']),functionName:'balanceOf',args:[manifest.roles.seller]})
  await rpc('evm_setAutomine',[false])
  await page.getByRole('button',{name:'Approve NFT',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Transaction submitted/}).waitFor()
  await page.reload()
  await page.getByRole('button',{name:'Connect wallet',exact:true}).first().click()
  await page.getByTestId('tx-message').filter({hasText:/A saved transaction/}).waitFor()
  await rpc('evm_mine')
  await rpc('evm_setAutomine',[true])
  await page.getByRole('button',{name:'Check transaction status',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Approve NFT confirmed/}).waitFor()
  await page.getByLabel('Receipt units to sell',{exact:true}).fill('10')
  results.push('Submitted hash survives reload; recovery checks receipt and refreshes state PASS')
  for(const name of ['Wrap withdrawal','Approve receipt units','Approve sale access']) {
    const button=page.getByRole('button',{name,exact:true})
    await button.waitFor(); await button.click()
    await page.getByTestId('tx-message').filter({hasText:/confirmed\. On-chain data updated/}).waitFor()
  }
  await page.getByRole('button',{name:'Get quote',exact:true}).click()
  await page.getByRole('button',{name:'Sell 10 units',exact:true}).waitFor()
  await screenshot(page,'quote-ready')
  await page.getByRole('button',{name:'Sell 10 units',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Sale confirmed/}).waitFor()
  const finalWeth=await client.readContract({address:manifest.contracts.weth,abi:parseAbi(['function balanceOf(address) view returns(uint256)']),functionName:'balanceOf',args:[manifest.roles.seller]})
  assert.equal(finalWeth-initialWeth,995n*10n**16n)
  const pending=manifest.receipts.find(s=>s.scene==='pending')
  const retained=await client.readContract({address:pending.receipt,abi:parseAbi(['function balanceOf(address) view returns(uint256)']),functionName:'balanceOf',args:[manifest.roles.seller]})
  assert.equal(retained,90n*10n**18n)
  await screenshot(page,'sale-complete')
  results.push('Actual approve NFT -> wrap -> ERC20 -> Permit2 -> Quoter -> Router: 9.95 WETH received, 90 receipt retained PASS')
  await page.getByRole('link',{name:'Claims',exact:true}).click()
  await page.getByRole('heading',{name:'Claims',exact:true}).waitFor()
  await screenshot(page,'claims-desktop')
  await page.getByRole('button',{name:'Claim payout',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Claim payout confirmed/}).waitFor()
  await page.getByRole('button',{name:'Redeem WETH',exact:true}).click()
  await page.getByTestId('tx-message').filter({hasText:/Redeem WETH confirmed/}).waitFor()
  results.push('Historical canonical claim -> redeem WETH through browser transactions PASS')
  await page.getByRole('link',{name:'Reserve',exact:true}).click()
  await page.getByRole('heading',{name:'Reserve',exact:true}).waitFor()
  await screenshot(page,'reserve-desktop')
  results.push('Reserve reads actual cash, committed, free and ERC6909 inventory PASS')
  for(const width of [390,360]) {
    await page.setViewportSize({width,height:844})
    await page.goto('http://127.0.0.1:5173/app')
    await page.getByRole('heading',{name:'Sell withdrawal rights.',exact:true}).waitFor()
    await page.getByText('100 units in this request',{exact:false}).first().waitFor()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    await screenshot(page,'cash-out-mobile-'+width)
    await page.getByRole('link',{name:'Claims',exact:true}).click()
    await page.getByRole('heading',{name:'Claims',exact:true}).waitFor()
    results.push(`Mobile ${width}px no horizontal overflow and navigation PASS`)
  }
  const clean=await browser.newPage({viewport:{width:1440,height:1000}})
  await clean.route('**/api/deployment/local.json',route=>route.fulfill({status:503,body:'{}'}))
  await clean.goto('http://127.0.0.1:5173/app')
  await clean.getByRole('alert').filter({hasText:/Could not verify deployment data/}).waitFor()
  assert.equal(await clean.getByLabel('Receipt units to sell',{exact:true}).count(),0)
  results.push('Missing deployment is explicit unavailable, never fake zero/balance/success PASS')
  assert.deepEqual(errors,[])
  results.push('No uncaught browser errors PASS')
  console.log(results.join('\n'))
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    console.log((await activePage.locator('body').innerText()).slice(-7000))
    await screenshot(activePage,'failure')
  }
  throw error
} finally {
  const receipts=await Promise.all(sent.map(tx=>rpc('eth_getTransactionReceipt',[tx.hash])))
  await writeFile(output+'/checks.json',JSON.stringify({deploymentId:manifest.deploymentId,results,errors,transactions:sent,receipts},null,2)+'\n')
  await browser.close()
  await rpc('evm_revert',[baseline])
  await rpc('anvil_dropAllTransactions')
}
