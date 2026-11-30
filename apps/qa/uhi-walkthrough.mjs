import assert from 'node:assert/strict'

const [playwright, origin] = process.argv.slice(2)
assert.ok(playwright && origin, 'Pass the Playwright module and the site URL')
const { chromium } = await import(playwright)
const browser = await chromium.launch()
try {
  for (const width of [320, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await context.addInitScript(() => {
      window.walletCalls = []
      window.ethereum = {
        on() {},
        removeListener() {},
        async request({ method }) {
          window.walletCalls.push(method)
          throw new Error('The walkthrough does not need a wallet')
        },
      }
    })
    const page = await context.newPage()
    const errors = []
    const deploymentReads = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => {
      if (request.url().includes('/api/deployment/')) deploymentReads.push(request.url())
    })
    await page.goto(origin.replace(/\/$/, '') + '/')
    await page.getByRole('link', { name: 'Explore demo', exact: true }).click()
    await page.getByRole('heading', { name: 'Follow a withdrawal', exact: true }).waitFor()
    const advance = label => page.getByRole('button', { name: label, exact: true }).click()
    await advance('Review sale')
    const field = page.getByRole('textbox', { name: 'Amount to sell' })
    await field.fill('0.0011')
    await page.getByRole('alert').filter({ hasText: 'Remaining bid capacity is 0.001 units.' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Show sale result', exact: true }).isDisabled(), true)
    await field.fill('0.0004')
    await advance('Show sale result')
    await page.getByRole('heading', { name: 'The seller keeps 80%', exact: true }).waitFor()
    await page.getByText('0.0006 units', { exact: true }).waitFor()
    await advance('See finalization')
    await advance('Show redemption')
    await page.getByText('0.001918 WETH', { exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'The seller redeems their share' }).evaluate(heading => heading === document.activeElement), true)
    const explorer = page.getByRole('link', { name: 'View request #1 sale' })
    assert.match(await explorer.getAttribute('href'), /sepolia\.basescan\.org\/tx\/0x2ac89ea8/)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await advance('Replay walkthrough')
    await page.getByRole('heading', { name: 'Curator funds the bid' }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.walletCalls), [])
    assert.deepEqual(deploymentReads, [])
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('UHI walkthrough passed on mobile and desktop without RPC reads or a wallet.')
} finally {
  await browser.close()
}
