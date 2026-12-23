// Times DraftingEditor on a 5,000 element drawing in Chromium: from each input to the frame after it.
// Needs `npm run build` first and Playwright with Chromium (not a dependency of this package).
//   node scripts/perf/large-drawing.cjs [cpu slowdown, default 1]
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

let chromium
try {
  ;({ chromium } = require('playwright'))
} catch {
  console.error('This script needs Playwright: npm install --no-save playwright && npx playwright install chromium')
  process.exit(1)
}

const here = __dirname
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'flowmat-perf-'))
const vite = path.join(here, '../../node_modules/.bin/vite')
execFileSync(vite, ['build', here, '--base', './', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], { stdio: 'inherit' })

const types = { '.js': 'text/javascript', '.html': 'text/html' }
const server = http.createServer((request, response) => {
  const file = path.join(out, request.url === '/' ? 'index.html' : request.url)
  if (!fs.existsSync(file)) {
    response.statusCode = 404
    return response.end()
  }
  response.setHeader('content-type', types[path.extname(file)] ?? 'application/octet-stream')
  fs.createReadStream(file).pipe(response)
})

const summary = (times) => {
  const sorted = [...times].sort((a, b) => a - b)
  return `${Math.round(sorted[Math.floor(sorted.length / 2)])} / ${Math.round(sorted[Math.floor(sorted.length * 0.95)])}`
}

server.listen(0, async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const session = await page.context().newCDPSession(page)
  const rate = Number(process.argv[2]) || 1
  await session.send('Emulation.setCPUThrottlingRate', { rate })

  const frame = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(() => done(performance.now())))))
  const measure = async (step, count = 30) => {
    const times = []
    for (let index = 0; index < count; index += 1) {
      const before = await page.evaluate(() => performance.now())
      await step(index)
      times.push((await frame()) - before)
    }
    return summary(times)
  }

  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.waitForSelector('.flowmat-editor-element', { state: 'attached', timeout: 120000 })
  const results = { 'cpu slowdown': rate }
  results['first draw ms'] = Math.round((await frame()) - (await page.evaluate(() => window.started)))
  const drawn = () => page.evaluate(() => document.querySelectorAll('.flowmat-editor-element').length)
  results['drawn, whole'] = await drawn()

  const box = await page.locator('.flowmat-editor-surface').boundingBox()
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  // What a gesture costs once it rests: the drawing drawn again for the new view.
  const redraw = () =>
    page.evaluate(
      () =>
        new Promise((done) => {
          const svg = document.querySelector('.flowmat-editor-surface')
          if (!svg.style.transform) return done(0)
          let started = performance.now()
          let longest = 0
          const watch = () => {
            longest = Math.max(longest, performance.now() - started)
            started = performance.now()
            if (svg.style.transform) return requestAnimationFrame(watch)
            requestAnimationFrame(() => done(Math.max(longest, performance.now() - started)))
          }
          requestAnimationFrame(watch)
        }),
    )
  const zoomAndPan = async (label) => {
    await page.mouse.move(middle.x, middle.y)
    results[`zoom, ${label}`] = await measure((index) => page.mouse.wheel(0, index < 15 ? -40 : 40))
    results[`redraw after zoom ms, ${label}`] = Math.round(await redraw())
    await page.mouse.down({ button: 'middle' })
    results[`pan, ${label}`] = await measure((index) => page.mouse.move(middle.x - index * 6, middle.y - index * 3))
    await page.mouse.up({ button: 'middle' })
    await redraw()
  }
  await zoomAndPan('whole')
  // Eight times closer, as when working on one part of a plant.
  await page.mouse.move(middle.x, middle.y)
  await page.mouse.wheel(0, -Math.log(8) / 0.0015)
  await frame()
  await redraw()
  results['drawn, close'] = await drawn()
  await zoomAndPan('close')

  results['pick (click)'] = await measure((index) => page.mouse.click(middle.x + index * 7, middle.y + index * 5), 15)

  // Click about until something is chosen, then drag one of its grips.
  const grips = page.locator('[data-grip]')
  for (let index = 0; index < 400 && (await grips.count()) === 0; index += 1) {
    await page.mouse.click(box.x + 40 + (index % 40) * 37, box.y + 40 + Math.floor(index / 40) * 71)
  }
  if ((await grips.count()) > 0) {
    const grip = await grips.first().boundingBox()
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    results['grip drag (pointer move)'] = await measure((index) => page.mouse.move(from.x + index * 7, from.y + index * 5))
    const released = await page.evaluate(() => performance.now())
    await page.mouse.up()
    results['grip drop ms'] = Math.round((await frame()) - released)
  }
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Line', exact: true }).click()
  await page.mouse.click(middle.x, middle.y)
  results['snap (pointer move)'] = await measure((index) => page.mouse.move(middle.x + index * 7, middle.y + index * 5))

  console.log(JSON.stringify(results, null, 1))
  await browser.close()
  server.close()
  fs.rmSync(out, { recursive: true, force: true })
})
