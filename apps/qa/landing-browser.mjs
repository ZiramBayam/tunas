import assert from 'node:assert/strict'
const { chromium } = await import(process.argv[2] || 'playwright')

const base = process.env.TUNAS_PREVIEW_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ executablePath: process.env.TUNAS_CHROMIUM })
const errors = []

try {
  for (const width of [1440, 768, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: width === 320 ? 667 : 844 }, hasTouch: width < 670 })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(base)
    await page.getByRole('heading', { name: 'Cash out a portion.' }).waitFor()
    const footerCanvas = await page.evaluate(() => ({
      closing: getComputedStyle(document.querySelector('#demo')).backgroundColor,
      html: getComputedStyle(document.documentElement).backgroundColor,
      body: getComputedStyle(document.body).backgroundColor,
      scrollbar: getComputedStyle(document.documentElement).scrollbarWidth,
    }))
    assert.equal(footerCanvas.html, footerCanvas.closing)
    assert.equal(footerCanvas.body, footerCanvas.closing)
    assert.equal(footerCanvas.scrollbar, 'none')
    await page.locator('.tiles span').first().waitFor({ state: 'attached' })
    await page.getByRole('link', { name: 'Try a split' }).click()
    await page.waitForFunction(() => location.hash === '#split' &&
      Number(getComputedStyle(document.querySelector('.stage')).getPropertyValue('--transition')) === 1)

    const geometry = await page.evaluate(() => {
      const stage = document.querySelector('.stage').getBoundingClientRect()
      const split = document.querySelector('#split').getBoundingClientRect()
      const payout = document.querySelector('#payout').getBoundingClientRect()
      return {
        side: stage.left - split.right,
        center: (stage.top + stage.bottom - split.top - split.bottom) / 2,
        gap: split.top - stage.bottom,
        nextGap: payout.top - stage.bottom,
        overflows: document.documentElement.scrollWidth > innerWidth,
      }
    })
    assert.equal(geometry.overflows, false)
    assert.ok(geometry.nextGap >= 0)
    assert.ok(width > 670 ? geometry.side > 0 && Math.abs(geometry.center) < 1 : Math.abs(geometry.gap - 23) < 1)

    const slider = page.getByRole('slider', { name: 'Share to sell' })
    const { x, y, width: track, height } = await slider.boundingBox()
    const at = share => x + 12 + (track - 24) * share
    await page.mouse.move(at(.10), y + height / 2)
    await page.mouse.down()
    await page.mouse.move(at(.376), y + height / 2, { steps: 8 })
    const sold = Number(await slider.inputValue())
    const ratio = await page.locator('.receipt').evaluate(el =>
      100 * el.querySelector('.sold').getBoundingClientRect().width / el.getBoundingClientRect().width)
    assert.ok(Math.abs(sold - 37.6) < 1)
    assert.ok(Math.abs(sold - ratio) < .1)
    await page.mouse.up()

    await slider.press('Home')
    assert.equal(await slider.inputValue(), '0')
    await slider.press('End')
    assert.equal(await slider.inputValue(), '100')
    await slider.press('ArrowLeft')
    assert.equal(await slider.inputValue(), '99.9')

    const payout = page.locator('#payout')
    const ticket = page.locator('.example')
    assert.equal(await payout.locator('[data-kept]').textContent(), '0.1%')
    assert.equal(await ticket.locator('[data-kept]').textContent(), '0.1%')
    const review = page.getByRole('button', { name: 'Review bid' })
    await review.click()
    const dialog = page.getByRole('dialog', { name: 'Your example bid.' })
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /99\.4005 WETH/)
    await page.keyboard.press('Escape')
    assert.equal(await review.evaluate(el => el === document.activeElement), true)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => !document.documentElement.classList.contains('lenis'))
    await page.getByRole('link', { name: 'Back to top' }).click()
    await page.waitForFunction(() => scrollY < 2)
    assert.equal(await page.locator('.stage > img').evaluate(img => getComputedStyle(img).transform), 'none')

    if (width === 390) {
      await review.click()
      await dialog.getByRole('link', { name: /Follow the withdrawal/ }).click()
      await page.waitForURL(base + '/app/demo')
      await page.getByRole('heading', { name: 'Follow a withdrawal', exact: true }).waitFor()
    }
    await page.close()
    console.log(`PASS ${width}px: receipt alignment, live split, review and reduced motion`)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
