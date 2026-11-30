/**
 * Clean screenshots (2x, emulator banner hidden) of a running local market: two teams x five tabs,
 * the instructor dashboard, the live /market view, and Settings with Prep Questions open.
 * Needs the stack up from KEEP=1 SHOTS=1 node spectrum-privacy-walk.mjs.
 *   node spectrum-screenshots.mjs <GID printed by the walk> <out dir>
 */
import { chromium } from 'playwright'
const [,, GID, OUT] = process.argv
const FE = 'http://localhost:5173'
const b = await chromium.launch()
const hide = async (p) => p.addStyleTag({ content: '.firebase-emulator-warning{display:none!important}' }).catch(()=>{})
for (const pid of ['p-01', 'p-02']) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await page.goto(`${FE}/?_pid=${pid}&_gid=${GID}&_session=tab`)
  await page.waitForSelector('[data-testid="market-room"]', { timeout: 30000 })
  for (const tab of ['general', 'ownership', 'teams', 'transactions', 'history']) {
    await page.locator(`[data-testid="tab-${tab}"]`).click()
    await page.waitForTimeout(1200); await hide(page)
    await page.screenshot({ path: `${OUT}/student-${pid}-${tab}.png`, fullPage: true })
  }
  await ctx.close()
}
// instructor views
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
for (const [name, route] of [['instructor-dashboard','/dashboard'],['instructor-market','/market'],['settings','/settings']]) {
  await page.goto(`${FE}${route}?_dev_game_instance_id=${GID}&_session=tab`)
  await page.waitForTimeout(5000); await hide(page)
  if (name === 'settings') {
    const btn = page.getByRole('button', { name: /Prep Questions/ })
    await btn.click().catch(()=>{}); await page.waitForTimeout(800); await hide(page)
    console.log('settings rows:', await page.locator('text=/^kc_/').count())
  }
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
}
await b.close()
