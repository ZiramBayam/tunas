import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createPublicClient, http, parseAbi } from 'viem'

const [playwright, manifestPath, rpcUrl, appUrl, output] = process.argv.slice(2)
assert.ok(playwright && manifestPath && output, 'Pass Playwright, alpha manifest, loopback RPC and app URL, and evidence directory')
for (const url of [rpcUrl, appUrl]) assert.match(url ?? '', /^http:\/\/127\.0\.0\.1:\d{1,5}$/)
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
assert.equal(manifest.environment, 'base-sepolia-alpha')
const node = createPublicClient({ transport: http(rpcUrl) })
const rpc = (method, params = []) => node.request({ method, params })
assert.equal(await node.getChainId(), 84532)
assert.match((await rpc('anvil_nodeInfo')).forkConfig.forkUrl, /^https:\/\/sepolia\.base\.org\/?$/)
assert.equal((await node.getTransactionReceipt({ hash: manifest.deploymentId })).blockHash, manifest.deploymentBlockHash)
const accounts = await rpc('eth_accounts')
const [operator, seller, other] = accounts
assert.equal(operator.toLowerCase(), manifest.roles.curator.toLowerCase())
const { inventory, hook, poolManager, weth, router } = manifest.contracts
const abi = parseAbi([
  'function requestFor(address) view returns (uint256)',
  'function availableIds() view returns (uint256[])',
  'function slots(uint256) view returns (address,address,uint128,uint128,uint64,bool,bool)',
  'function balanceOf(address) view returns (uint256)',
  'function balanceOf(address,uint256) view returns (uint256)',
  'function bids(address) view returns (uint256,uint256,uint256,uint64)',
  'function swapFills(address) view returns (uint256)',
  'function totalReserved() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function cash() view returns (uint256)',
])
const read = (address, functionName, ...args) => node.readContract({ address, abi, functionName, args })
const { chromium } = await import(playwright)
const browser = await chromium.launch()
const baseline = await rpc('evm_snapshot')
await mkdir(output, { recursive: true })
const confirmed = {}
const errors = []

try {
  async function openWallet(address, width) {
    const recordVideo = address === seller && process.env.TUNAS_ALPHA_RECORD === '1'
      ? { dir: output, size: { width, height: 900 } } : undefined
    const context = await browser.newContext({ viewport: { width, height: 900 }, recordVideo })
    let rejectNext = false
    let loseNext = false
    await context.route('https://sepolia.base.org/**', async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' }
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const response = await fetch(rpcUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData(),
      })
      await route.fulfill({ contentType: 'application/json', headers, body: await response.text() })
    })
    await context.exposeBinding('alphaRpc', async (_source, method, args) => {
      if (method === 'eth_sendTransaction' && rejectNext) {
        rejectNext = false
        return { error: 'User rejected the request.', code: 4001 }
      }
      const value = await rpc(method, args)
      if (method === 'eth_sendTransaction' && loseNext) {
        loseNext = false
        return { error: 'Wallet transport interrupted.', code: -32603 }
      }
      return value
    })
    await context.addInitScript(wallet => {
      let connected = sessionStorage.getItem('alpha-connected') === '1'
      window.ethereum = {
        on() {},
        removeListener() {},
        async request({ method, params = [] }) {
          if (method === 'eth_accounts') return connected ? [wallet] : []
          if (method === 'eth_requestAccounts') {
            connected = true
            sessionStorage.setItem('alpha-connected', '1')
            return [wallet]
          }
          if (method === 'eth_chainId') return '0x14a34'
          const result = await window.alphaRpc(method, params)
          if (result?.error) throw Object.assign(new Error(result.error), { code: result.code })
          return result
        },
      }
    }, address)
    const page = await context.newPage()
    page.setDefaultTimeout(65000)
    page.on('pageerror', error => errors.push(error.message))
    const button = name => page.getByRole('main').getByRole('button', { name, exact: true })
    const transact = async (label, confirmation = label) => {
      await button(label).click()
      await page.getByTestId('tx-message').filter({ hasText: confirmation + ' confirmed' }).waitFor()
      const href = await page.getByTestId('tx-hash').getByRole('link').getAttribute('href')
      const hash = href.split('/').at(-1)
      const receipt = await node.getTransactionReceipt({ hash })
      assert.equal(receipt.status, 'success')
      confirmed[label] = hash
      return hash
    }
    return { page, button, transact, reject: () => { rejectNext = true }, lose: () => { loseNext = true } }
  }

  assert.equal((await read(inventory, 'availableIds')).length, 5)
  const alice = await openWallet(seller, 390)
  await alice.page.goto(appUrl)
  await alice.page.getByRole('link', { name: 'Open app', exact: true }).click()
  await alice.page.getByRole('heading', { name: 'Your withdrawals' }).waitFor()
  await alice.button('Connect wallet').click()
  await alice.page.getByText('Base Sepolia Alpha', { exact: true }).waitFor()
  await alice.page.screenshot({ path: resolve(output, 'alpha-stock-mobile.png'), fullPage: true })
  alice.reject()
  await alice.button('Get test withdrawal').click()
  await alice.page.getByTestId('tx-message').filter({ hasText: 'rejected' }).waitFor()
  assert.equal(await read(inventory, 'requestFor', seller), 0n)
  alice.lose()
  await alice.button('Get test withdrawal').click()
  await alice.button('Check transaction status').waitFor()
  await alice.page.reload()
  await alice.button('Check transaction status').click()
  await alice.page.getByTestId('tx-message').filter({ hasText: 'Get test withdrawal confirmed' }).waitFor()
  const id = await read(inventory, 'requestFor', seller)
  assert.equal(id, 1n)
  assert.equal(await alice.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

  const bob = await openWallet(other, 1280)
  await bob.page.goto(appUrl + '/app')
  await bob.button('Connect wallet').click()
  await bob.transact('Get test withdrawal')
  assert.notEqual(await read(inventory, 'requestFor', other), id)
  assert.equal((await read(inventory, 'availableIds')).length, 3)
  console.log('Two fresh wallets took different requests, including a recovered wallet response.')
  await bob.page.goto(appUrl + '/app/reserve')
  await bob.page.getByRole('heading', { name: 'Alpha inventory' }).waitFor()
  assert.equal(await bob.button('Prepare test withdrawal').count(), 0)

  const [receipt] = await read(inventory, 'slots', id)
  const initialWallet = await read(weth, 'balanceOf', seller)
  const initialReserve = await read(hook, 'cash')
  const amount = alice.page.getByRole('textbox', { name: 'Receipt units to sell' })
  await amount.fill('0.0011')
  await alice.page.getByText('The amount exceeds bid capacity.').waitFor()
  assert.equal(await alice.button('Sale unavailable').isDisabled(), true)
  await amount.fill('0.0004')
  for (const label of ['Approve NFT', 'Wrap withdrawal', 'Approve receipt units', 'Approve sale access'])
    await alice.transact(label)
  await alice.button('Get quote').click()
  const review = alice.page.getByRole('dialog', { name: 'Review your sale.' })
  await review.getByText('0.000398', { exact: true }).waitFor()
  await review.getByText(/Estimated execution fee:/).waitFor()
  await alice.page.screenshot({ path: resolve(output, 'alpha-sale-review.png'), fullPage: true })
  await review.getByRole('button', { name: 'Sell 0.0004 units' }).click()
  await alice.page.getByRole('heading', { name: 'Your partial sale is confirmed.' }).waitFor()
  await alice.page.getByText('0.000398', { exact: true }).waitFor()
  const sale = (await alice.page.getByRole('link', { name: 'View sale' }).getAttribute('href')).split('/').at(-1)
  assert.equal((await node.getTransaction({ hash: sale })).to.toLowerCase(), router.toLowerCase())
  const sold = {
    paid: await read(weth, 'balanceOf', seller) - initialWallet,
    retained: await read(receipt, 'balanceOf', seller),
    reserveCash: await read(hook, 'cash'),
    reserveInventory: await read(poolManager, 'balanceOf', hook, BigInt(receipt)),
    bid: await read(hook, 'bids', receipt),
    units: await read(hook, 'swapFills', receipt),
  }
  assert.equal(sold.paid, 398000000000000n)
  assert.equal(sold.retained, 1600000000000000n)
  assert.equal(initialReserve - sold.reserveCash, sold.paid)
  assert.equal(sold.reserveInventory, 400000000000000n)
  assert.equal(sold.bid[1], 600000000000000n)
  assert.equal(sold.bid[2], 597000000000000n)
  assert.equal(sold.units, sold.reserveInventory)
  console.log('Sale confirmed with the expected WETH payment, retained units and reserve accounting.')

  await alice.page.reload()
  await alice.transact('Finalize test withdrawal')
  assert.deepEqual((await read(hook, 'bids', receipt)).slice(1, 3), [0n, 0n])
  await alice.transact('Claim payout')
  assert.equal(await read(weth, 'balanceOf', receipt), 1900000000000000n)
  await alice.transact('Redeem WETH')
  assert.equal(await read(weth, 'balanceOf', seller) - initialWallet - sold.paid, 1520000000000000n)
  assert.equal(await read(receipt, 'balanceOf', seller), 0n)
  assert.equal(await read(receipt, 'totalSupply'), 400000000000000n)
  console.log('The same request was finalized, claimed and redeemed.')
  await alice.page.getByRole('link', { name: 'View payout history' }).click()
  await alice.page.getByRole('heading', { name: 'Payout history', exact: true }).waitFor()
  await alice.page.screenshot({ path: resolve(output, 'alpha-payout.png'), fullPage: true })

  const curator = await openWallet(operator, 1280)
  await curator.page.goto(appUrl + '/app/reserve')
  await curator.page.getByRole('button', { name: 'Connect wallet', exact: true }).first().click()
  await curator.page.getByRole('textbox', { name: 'Amount in WETH' }).fill('0.001')
  for (const action of ['Wrap test ETH', 'Approve reserve funding', 'Fund reserve', 'Prepare test withdrawal', 'Fund bid'])
    await curator.transact(action)
  assert.equal((await read(inventory, 'availableIds')).length, 4)
  await curator.page.screenshot({ path: resolve(output, 'alpha-curator.png'), fullPage: true })
  assert.deepEqual(errors, [])
  await writeFile(resolve(output, 'alpha-browser-proof.json'), JSON.stringify(
    { deployment: manifest.deploymentId, source: 'Base Sepolia Anvil rehearsal', id, receipt, sale, sold, confirmed },
    (_key, value) => typeof value === 'bigint' ? String(value) : value, 2,
  ) + '\n')
  const video = alice.page.video()
  if (video) {
    await alice.page.context().close()
    await video.saveAs(resolve(output, 'alpha-rehearsal.webm'))
    await video.delete()
  }
  console.log('Alpha browser rehearsal passed: two new wallets, lost-response recovery, same-request sale and payout, and curator replenishment.')
} finally {
  await browser.close()
  assert.equal(await rpc('evm_revert', [baseline]), true)
}
