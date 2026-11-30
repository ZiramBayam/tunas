import { readFile, mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium } = await import(process.argv[2] || 'playwright')
const m = JSON.parse(await readFile('../deployments/local.json', 'utf8'))
const browser = await chromium.launch({ headless: true })
const output = 'artifacts/tunas'
const results = [], errors = []
await mkdir(output, { recursive: true })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' })
  await context.exposeBinding('readRpc', async (_source, method, params) => {
    assert.ok(!/send|sign|wallet_|anvil_|evm_/.test(method), 'Smoke runner is read-only')
    const response = await fetch(m.rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const r = await response.json(); if (r.error) throw new Error(r.error.message); return r.result
  })
  await context.addInitScript(account => {
    window.ethereum = { on() {}, removeListener() {}, request: async ({ method, params = [] }) => {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account]
      return window.readRpc(method, params)
    } }
  }, m.roles.seller)
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(90000)
  for (const [route, title] of [['app', 'Sell withdrawal rights.'], ['app/claims', 'Claims'], ['app/reserve', 'Reserve']]) {
    await page.goto('http://127.0.0.1:5173/' + route)
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    if (route === 'app') await page.getByText('100 units in this request', { exact: false }).waitFor()
    if (route === 'app/claims') await page.getByText('In the queue', { exact: true }).waitFor()
    if (route === 'app/reserve') await page.getByText('100 WETH', { exact: true }).first().waitFor()
    if (route === 'app') await page.getByLabel('Receipt units to sell', { exact: true }).fill('10')
    const appErrors = await page.locator('[role="alert"].text-destructive').allTextContents()
    assert.deepEqual(appErrors, [])
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${output}/${route.replaceAll("/", "-")}-final-desktop.png`, fullPage: true, style: 'nextjs-portal {visibility:hidden}' })
    results.push(`${title}: live baseline data, no errors, final desktop screenshot PASS`)
  }
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('http://127.0.0.1:5173/app')
    await page.getByText('100 units in this request', { exact: false }).first().waitFor()
    await page.getByLabel('Receipt units to sell', { exact: true }).fill('10')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${output}/dashboard-final-mobile-${width}.png`, fullPage: true, style: 'nextjs-portal {visibility:hidden}' })
    results.push(`Final connected-wallet view at ${width}px: no overflow PASS`)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder('Search Tunas…').waitFor()
  assert.equal(await page.getByText('Send to', { exact: false }).count(), 0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Toggle theme', exact: true }).click()
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
  await page.screenshot({ path: `${output}/dashboard-final-dark.png`, fullPage: true, style: 'nextjs-portal {visibility:hidden}' })
  await page.goto('http://127.0.0.1:5173/transfers')
  assert.equal(new URL(page.url()).pathname, '/app')
  assert.equal((await page.request.get('http://127.0.0.1:5173/api/deployment/.env')).status(), 404)
  assert.deepEqual(errors, [])
  results.push('Tunas command palette, theme, legacy redirect and restricted file endpoint PASS')
  console.log(results.join('\n'))
} finally {
  await writeFile(output + '/smoke.json', JSON.stringify({ results, errors }, null, 2) + '\n')
  await browser.close()
}
