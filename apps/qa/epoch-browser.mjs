import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [playwrightPath, baseUrl, outputPath] = process.argv.slice(2)
if (!playwrightPath || !baseUrl || !outputPath) {
  throw new Error('Usage: node apps/qa/epoch-browser.mjs <playwright index.mjs> <app URL> <evidence directory>')
}
const epochUrl = new URL('app/epoch/', baseUrl.endsWith('/') ? baseUrl : baseUrl + '/').href
const output = resolve(outputPath)
await mkdir(output, { recursive: true })
const { chromium } = await import(pathToFileURL(resolve(playwrightPath)).href)
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    recordVideo: { dir: output, size: { width: 1280, height: 900 } },
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(epochUrl)
  await page.getByRole('heading', { name: 'Curated liquidity epoch' }).waitFor()
  const stages = [
    ['Two LPs fund the epoch', '100 WETH'],
    ['Curator bids across three markets', '58.8 WETH'],
    ['Sellers fill through Universal Router', '14.7 WETH'],
    ['A modeled haircut reaches the vault', '-0.1 WETH'],
    ['The second redemption offsets the loss', '14.7 WETH'],
    ['Anyone can close after expiry', '100 WETH'],
    ['LPs redeem the realized assets', '0 WETH'],
  ]
  for (const [title, amount] of stages) {
    const summary = page.getByText(title, { exact: true })
    const panel = summary.locator('..')
    if (!await panel.evaluate(element => element.open)) await summary.click()
    await panel.getByText(amount, { exact: true }).first().waitFor()
    await panel.scrollIntoViewIfNeeded()
    await page.waitForTimeout(2400)
    await summary.click()
  }
  await page.getByRole('heading', { name: 'Fork transaction receipts' }).scrollIntoViewIfNeeded()
  await page.getByText('Rejected duplicate-request bid', { exact: true }).waitFor()
  await page.waitForTimeout(3200)
  assert.deepEqual(errors, [])

  const video = page.video()
  await context.close()
  await video.saveAs(resolve(output, 'epoch-demo.webm'))

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await mobile.goto(epochUrl)
  await mobile.getByRole('heading', { name: 'Curated liquidity epoch' }).waitFor()
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await mobile.getByText('A modeled haircut reaches the vault', { exact: true }).click()
  await mobile.getByText('-0.1 WETH', { exact: true }).waitFor()
  console.log('Epoch walkthrough verified at 1280px and 390px')
} finally {
  await browser.close()
}
