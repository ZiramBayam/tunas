import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createPublicClient, http, parseAbi } from 'viem'

const [playwright, manifestPath, rpcUrl, appUrl, output] = process.argv.slice(2)
assert.ok(playwright && manifestPath && appUrl && output, 'Pass Playwright, manifest, loopback RPC, app URL and output directory')
assert.match(rpcUrl, /^http:\/\/127\.0\.0\.1:\d{1,5}$/)
assert.match(appUrl, /^http:\/\/127\.0\.0\.1:\d{1,5}$/)
const { chromium } = await import(playwright)
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
const rpc = createPublicClient({ transport: http(rpcUrl) })
const request = (method, params = []) => rpc.request({ method, params })
assert.equal(manifest.environment, 'base-sepolia')
assert.equal(await rpc.getChainId(), 84532)
assert.match((await request('anvil_nodeInfo')).forkConfig.forkUrl, /^https:\/\/sepolia\.base\.org\/?$/)
assert.equal((await rpc.getTransactionReceipt({ hash: manifest.deploymentId })).blockHash, manifest.deploymentBlockHash)

const { weth, hook, poolManager, router } = manifest.contracts
const { seller } = manifest.roles
const [pending, finalized] = manifest.receipts.map(scene => scene.receipt)
const abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function balanceOf(address,uint256) view returns (uint256)',
  'function cash() view returns (uint256)',
  'function totalReserved() view returns (uint256)',
  'function bids(address) view returns (uint256,uint256,uint256,uint64)',
  'function totalSupply() view returns (uint256)',
  'function settled() view returns (bool)',
])
const read = (address, functionName, ...args) => rpc.readContract({ address, abi, functionName, args })
const state = async () => {
  const [wallet, retained, inventory, cash, reserved, [, capacity, bidCash], finalizedSupply, settled] = await Promise.all([
    read(weth, 'balanceOf', seller), read(pending, 'balanceOf', seller),
    read(poolManager, 'balanceOf', hook, BigInt(pending)), read(hook, 'cash'), read(hook, 'totalReserved'),
    read(hook, 'bids', pending), read(finalized, 'totalSupply'), read(finalized, 'settled'),
  ])
  return { wallet, retained, inventory, cash, reserved, capacity, bidCash, finalizedSupply, settled }
}
const baseline = await request('evm_snapshot')
const browser = await chromium.launch({ headless: true })
await mkdir(output, { recursive: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.route('**/api/deployment/**', async route => {
    const file = new URL(route.request().url()).pathname.replace('/api/deployment/base-sepolia/', '')
    assert.ok(file === 'manifest.json' || Object.values(manifest.build.abis).some(entry => entry.file === 'base-sepolia/' + file))
    await route.fulfill({ contentType: 'application/json', body: await readFile(resolve(dirname(manifestPath), file)) })
  })
  await context.route('https://sepolia.base.org/**', async route => {
    const headers = { 'access-control-allow-origin': '*' }
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { ...headers, 'access-control-allow-headers': 'content-type' } })
      return
    }
    const response = await fetch(rpcUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData(),
    })
    await route.fulfill({ status: response.status, headers, contentType: 'application/json', body: await response.text() })
  })
  const hashes = []
  await context.exposeBinding('rehearsalRpc', async (_source, method, params) => {
    const result = await request(method, params)
    if (method === 'eth_sendTransaction') hashes.push(result)
    return result
  })
  await context.addInitScript(({ account }) => {
    const listeners = {}
    let chain = '0x2105', connected = false, added = false
    window.ethereum = {
      on: (name, fn) => { (listeners[name] ??= []).push(fn) },
      removeListener: (name, fn) => { listeners[name] = listeners[name].filter(handler => handler !== fn) },
      request: async ({ method, params = [] }) => {
        if (method === 'eth_accounts') return connected ? [account] : []
        if (method === 'eth_requestAccounts') { connected = true; return [account] }
        if (method === 'eth_chainId') return chain
        if (method === 'wallet_addEthereumChain') {
          if (params[0].chainId !== '0x14a34' || params[0].rpcUrls[0] !== 'https://sepolia.base.org')
            throw new Error('Unexpected chain configuration')
          added = true
          return null
        }
        if (method === 'wallet_switchEthereumChain') {
          if (!added) throw Object.assign(new Error('Chain not added'), { code: 4902 })
          chain = params[0].chainId
          for (const listener of listeners.chainChanged ?? []) listener(chain)
          return null
        }
        return window.rehearsalRpc(method, params)
      },
    }
  }, { account: seller })

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(45000)
  await page.goto(appUrl + '/app')
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  await page.getByRole('heading', { name: 'Sell withdrawal rights.', exact: true }).waitFor()
  await page.getByText('Sepolia Demo', { exact: true }).waitFor()
  await page.getByText('0.002 units', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'Connect wallet', exact: true }).first().click()
  await page.getByText('Switch to Base Sepolia to enable transactions.', { exact: true }).waitFor()
  assert.equal(hashes.length, 0)
  const saleAction = page.getByRole('region', { name: 'Sale action' })
  await saleAction.getByRole('button', { name: 'Switch to Base Sepolia', exact: true }).click()
  await page.getByText('Switch to Base Sepolia to enable transactions.', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByLabel('Receipt units to sell', { exact: true }).fill('0.0004')
  await page.setViewportSize({ width: 390, height: 844 })
  const firstAction = saleAction.getByRole('button', { name: 'Approve NFT', exact: true })
  await firstAction.waitFor({ timeout: 5000 })
  const field = await page.getByLabel('Receipt units to sell', { exact: true }).boundingBox()
  const button = await firstAction.boundingBox()
  assert.ok(button.y > field.y && button.y - field.y < 210, 'The next action stays close to the amount on mobile')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const transact = async (button, confirmation = button) => {
    await page.getByRole('button', { name: button, exact: true }).click()
    await page.getByTestId('tx-message').filter({ hasText: confirmation + ' confirmed' }).waitFor()
    const link = page.getByTestId('tx-hash').getByRole('link')
    assert.equal(await link.getAttribute('href'), 'https://sepolia.basescan.org/tx/' + hashes.at(-1))
  }

  const before = await state()
  for (const button of ['Approve NFT', 'Wrap NFT', 'Approve receipt', 'Authorize this sale']) await transact(button)
  await page.getByRole('button', { name: 'Get quote', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'Review your sale.' })
  await review.waitFor()
  await review.getByText('0.000398', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  assert.equal(hashes.length, 4)
  await page.getByRole('button', { name: 'Review quote', exact: true }).click()
  await review.waitFor()
  assert.equal(await page.getByTestId('weth-output').innerText(), '0.000398')
  assert.equal(await page.getByTestId('retained-rights').innerText(), '80%')
  await page.screenshot({ path: resolve(output, 'quote.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => {
    const sheet = document.querySelector('[data-slot=dialog-content]')
    return sheet && Math.abs(sheet.getBoundingClientRect().bottom - innerHeight) < 2
  }, undefined, { timeout: 5000 })
  await page.screenshot({ path: resolve(output, 'quote-mobile.png') })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await transact('Confirm in wallet', 'Sale')
  const sold = await state()
  assert.equal(sold.wallet - before.wallet, 398000000000000n)
  assert.equal(sold.retained, 1600000000000000n)
  assert.equal(sold.capacity, 600000000000000n)
  assert.equal(sold.cash, 1102000000000000n)
  assert.equal(await page.getByTestId('retained-rights').innerText(), '80%')
  assert.equal(sold.reserved, 597000000000000n)
  assert.equal(sold.bidCash, sold.reserved)
  assert.equal(sold.inventory, 400000000000000n)
  assert.equal((await rpc.getTransaction({ hash: hashes.at(-1) })).to.toLowerCase(), router.toLowerCase())

  await page.getByRole('link', { name: 'Claims', exact: true }).click()
  await page.getByText('80%', { exact: true }).waitFor()
  await transact('Claim to wrapper')
  assert.equal(await read(weth, 'balanceOf', finalized), 950000000000000n)
  await page.screenshot({ path: resolve(output, 'claim.png'), fullPage: true })
  await transact('Redeem WETH', 'Redeem WETH')
  const redeemed = await state()
  assert.equal(redeemed.wallet - sold.wallet, 950000000000000n)
  assert.equal(redeemed.finalizedSupply, 0n)
  assert.equal(redeemed.settled, true)

  await page.getByRole('link', { name: 'Reserve', exact: true }).click()
  await page.getByText('0.001102 WETH', { exact: true }).waitFor()
  await page.getByRole('row').filter({ hasText: '#1' }).getByText('0.0006 units', { exact: true }).waitFor()
  await page.screenshot({ path: resolve(output, 'reserve.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  for (const [route, title] of [['/app', 'Sell withdrawal rights.'], ['/app/claims', 'Claims'], ['/app/reserve', 'Reserve']]) {
    await page.goto(appUrl + route)
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth), 'none')
    if (route === '/app') {
      await page.getByText('0.002 units', { exact: true }).first().waitFor()
      await page.mouse.move(200, 500)
      await page.mouse.wheel(0, 320)
      await page.waitForFunction(() => scrollY > 0)
    }
  }
  assert.equal(hashes.length, 7)
  for (const hash of hashes) assert.equal((await rpc.getTransactionReceipt({ hash })).status, 'success')
  assert.deepEqual(errors, [])
  await writeFile(resolve(output, 'browser-evidence.json'), JSON.stringify(
    { deploymentId: manifest.deploymentId, before, sold, redeemed, hashes }, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2,
  ) + '\n')
  console.log('Base Sepolia Anvil browser rehearsal passed: network switch, quote, sale, retained rights, claim, redeem and reserve.')
} finally {
  await browser.close()
  assert.equal(await request('evm_revert', [baseline]), true)
}
