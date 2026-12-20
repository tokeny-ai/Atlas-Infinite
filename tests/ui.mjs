import { chromium } from 'playwright'
import { checkUpdates } from './enrichment-ui.mjs'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome', headless: true })
const host = 'http://127.0.0.1:' + (process.env.PORT || 4317)
const errors = []
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: 'reduce',
      hasTouch: width < 600,
    })
    page.on('pageerror', (err) => errors.push(err.message))
    let articles = 0
    await page.route('**/api/dossier', async (route) => {
      articles++
      const photos = ['titan.jpg', 'rings.jpg'].map((s, i) => ({
        url: '/space/' + s,
        source: 'https://science.nasa.gov/',
        caption: '图像 ' + (i + 1),
      }))
      const rows = [
        { kind: 'gallery', images: photos },
        {
          kind: 'clips',
          videos: [
            {
              url: '/video-test.webm',
              label: '飞越记录',
              caption: '示例影像',
              source: 'https://commons.wikimedia.org/',
            },
          ],
        },
        {
          kind: 'story',
          story: {
            timelineTitle: '探测年表',
            timeline: [['2005 年', '抵达', '惠更斯号降落。']],
            chapters: [
              { title: '穿过云层', body: '惠更斯号拍摄了土卫六的地貌。', picture: 1, caption: '对比图' },
            ],
          },
        },
        { kind: 'end', status: 'ready' },
      ]
      await route.fulfill({ body: rows.map((r) => JSON.stringify(r)).join('\n') + '\n' })
    })
    page.setDefaultTimeout(5200)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const tapCard = (part) => {
      const surface = page.locator('.node.center .cover ' + part)
      return width < 600 ? surface.tap() : surface.click()
    }
    const has = async (text) =>
      page.waitForFunction(
        (t) =>
          document.querySelector('h1')?.textContent === t &&
          !document.querySelector('.cover[aria-busy="true"]'),
        text
      )
    await page.goto(host)
    await has('土星')
    assert.equal(await page.locator('.tile').count(), 6)
    assert.equal(await page.locator('.inquiry').count(), 3)
    const starting = await page.evaluate(() => localStorage.getItem('atlas.space.v1'))
    await click('词条')
    assert.equal(await page.locator('.tile:not(.inquiry)').count(), 6)
    await click('追问')
    assert.equal(await page.locator('.inquiry').count(), 6)
    assert.equal(await page.evaluate(() => localStorage.getItem('atlas.space.v1')), starting)
    await click('精选')
    if (width > 810) {
      const tile = page.locator('.tile').first()
      const prev = await tile.boundingBox()
      await page.mouse.move(prev.x + 70, prev.y + 44)
      await page.mouse.down()
      await page.mouse.move(prev.x + 30, prev.y + 24, { steps: 6 })
      await page.mouse.up()
      await page.waitForTimeout(150)
      assert.ok(Math.abs((await tile.boundingBox()).x - prev.x + 40) < 1)
      await has('土星')
      await click('放大')
      assert.equal(await page.locator('.percent').textContent(), '122%')
      await click('回到中心')
    }
    // Hold a request open. The selected tile should travel to the center immediately,
    // without a modal, background blur or writing an unfinished node to storage.
    const hold = Promise.withResolvers()
    const slow = async (route) => {
      await hold.promise
      await route.abort().catch(() => {})
    }
    await page.route('**/api/explore', slow)
    const original = await page.evaluate(() => localStorage.getItem('atlas.space.v1'))
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const target = page.locator('[data-node="土卫六"]')
    const start = await target.boundingBox()
    await click('探索土卫六')
    await target.locator('.cover[aria-busy="true"]').waitFor()
    if (width > 810) {
      await page.waitForFunction(
        ([low, high]) => {
          const el = document.querySelector('.node.center')
          const box = el.getBoundingClientRect()
          return (
            box.width > low &&
            box.width < high &&
            document.querySelector('.canvas') &&
            getComputedStyle(el).opacity === '1'
          )
        },
        [start.width + 1, 413]
      )
    }
    await page.waitForTimeout(660)
    const end = await target.boundingBox()
    assert.ok(Math.abs(end.x + end.width / 2 - width / 2) < 2)
    assert.ok(end.width > start.width * 1.8)
    await tapCard('.hero')
    await page.getByText('正在准备详解…').waitFor()
    assert.equal(await page.locator('[role=dialog],.pending,.veil').count(), 0)
    assert.equal(await page.locator('.canvas').evaluate((el) => getComputedStyle(el).filter), 'none')
    assert.equal(await page.evaluate(() => localStorage.getItem('atlas.space.v1')), original)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await click('后退')
    await has('土星')
    assert.equal(await page.getByRole('dialog').count(), 0)
    hold.resolve()
    await page.unroute('**/api/explore', slow)
    await click('探索土卫六')
    await has('土卫六')
    assert.equal(await page.getByRole('dialog').count(), 0)
    await click('收藏节点')
    assert.equal(await page.getByRole('dialog').count(), 0)
    const hero = await page.locator('.center .hero').boundingBox()
    await page.mouse.move(hero.x + 60, hero.y + 70)
    await page.mouse.down()
    await page.mouse.move(hero.x + 85, hero.y + 95, { steps: 5 })
    await page.mouse.up()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await tapCard('.hero')
    await page.locator('.chronology time').waitFor()
    await page.getByRole('dialog').getByRole('heading', { name: '土卫六', exact: true }).waitFor()
    await click('下一张照片')
    assert.equal(await page.locator('.portrait img').getAttribute('src'), '/space/rings.jpg')
    await click('上一张照片')
    assert.equal(await page.locator('.portrait img').getAttribute('src'), '/space/titan.jpg')
    assert.equal(await page.locator('.chapter figure').count(), 1)
    assert.ok(await page.getByRole('button', { name: '播放影像飞越记录' }).isVisible())
    assert.ok(await page.locator('.reader').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await click('关闭')
    await click('阅读详解')
    await page.locator('.chronology time').waitFor()
    assert.equal(articles, 1)
    assert.ok((await page.getByRole('dialog').innerText()).includes('甲烷'))
    if (width > 810) {
      await page
        .locator('.reading p')
        .first()
        .evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el.firstChild)
          range.setEnd(el.firstChild, 3)
          window.getSelection().removeAllRanges()
          window.getSelection().addRange(range)
        })
      await page.locator('.selected-text').waitFor()
      await page.evaluate(() => window.getSelection().removeAllRanges())
    }
    await click('关闭')
    await click('后退')
    await has('土星')
    await click('前进')
    await has('土卫六')
    await page.locator('.map-toggle').click()
    assert.ok((await page.locator('.overview .tile').count()) > 7)
    await click('回到焦点')
    await page.reload()
    await has('土卫六')
    await click('取消收藏')
    await tapCard('.summary')
    await page.locator('.chapter .inline-topic').filter({ hasText: '惠更斯号' }).waitFor()
    await page.locator('.chronology .inline-topic').filter({ hasText: '惠更斯号' }).waitFor()
    await click('关闭')
    await click('新建画布')
    await has('今天想探索什么？')
    await page.locator('input').fill('土星环')
    await page.keyboard.press('Enter')
    await has('土星环')
    // An interrupted stream leaves the local reading intact. Retrying should not reuse the error.
    await page.route(
      '**/api/dossier',
      (route) =>
        route.fulfill({
          body: JSON.stringify({ kind: 'clips', videos: [] }) + '\n',
        }),
      { times: 1 }
    )
    await click('阅读详解')
    await page.getByRole('button', { name: '重新加载' }).waitFor()
    assert.ok((await page.getByRole('dialog').innerText()).includes('从尘埃到山峰'))
    assert.equal(await page.locator('video').count(), 0)
    await click('重新加载')
    await page.locator('.chronology time').waitFor()
    await click('关闭')
    await click('切换画布')
    await page.locator('.listitem').filter({ hasText: '土星 · 探索' }).click()
    await has('土卫六')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await page.route('**/api/reference?*', (route) => route.fulfill({ json: null }))
    await page.route('**/api/illustrations?*', (route) =>
      route.fulfill({ json: [{ url: '/space/enceladus.jpg', source: 'https://science.nasa.gov/' }] })
    )
    await page.route('**/api/explore', (route) =>
      route.fulfill({
        body:
          JSON.stringify({
            kind: 'done',
            node: {
              title: '无百科条目测试',
              en: 'Photo test',
              category: '测试',
              research: {
                at: Date.now(),
                state: 'matched',
                sources: [
                  { site: 'example.edu.cn', url: 'https://example.edu.cn/source', title: '原始资料' },
                ],
                checks: [
                  {
                    key: 'summary',
                    claim: '回退检查',
                    status: 'single',
                    links: [{ id: 1, quote: '来自资料的一段文字', against: false }],
                  },
                ],
              },
              summary: '回退检查',
              facts: [],
              sections: [],
              related: [{ title: '分支一' }, { title: '分支二' }],
            },
          }) + '\n',
      })
    )
    await page.locator('input').fill('无百科条目测试')
    await page.keyboard.press('Enter')
    await has('无百科条目测试')
    await page.locator('.hero img.ready[src="/space/enceladus.jpg"]').waitFor()
    await click('阅读详解')
    await click('核验')
    await page.locator('.proof-group summary').first().click()
    assert.equal(
      await page.locator('.proof-group .excerpt').getAttribute('href'),
      'https://example.edu.cn/source'
    )
    assert.ok(await page.locator('.reader').evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (await page.getByRole('button', { name: '重新核验' }).count()) {
      await page.route('**/api/recheck', (route) =>
        route.fulfill({ json: { state: 'unavailable', sources: [], checks: [] } })
      )
      await click('重新核验')
      await page.getByText('未找到新的可用依据，已保留上次核验。').waitFor()
      assert.equal(await page.locator('.proof-group .excerpt').count(), 1)
      await page.unroute('**/api/recheck')
    }
    await click('关闭')
    await page.unroute('**/api/explore')
    // An old board can request questions without replacing its original article.
    if (await page.getByRole('button', { name: '生成追问' }).count()) {
      await page.route('**/api/questions', (route) =>
        route.fulfill({ json: [{ angle: '证据', ask: '最早的记录是什么？' }] })
      )
      await click('生成追问')
      await page.getByRole('button', { name: '追问最早的记录是什么？' }).waitFor()
      await has('无百科条目测试')
    }
    await click('后退')
    await has('土卫六')
    await click('后退')
    await has('土星')
    await click('追问')
    const ask = '土星环为何有时会消失？'
    const ready = Promise.withResolvers()
    let calls = 0
    await page.route('**/api/explore', async (route) => {
      const { query, angle, current } = route.request().postDataJSON()
      assert.equal(query, ask)
      assert.equal(angle, '观测')
      assert.equal(current.title, '土星')
      calls++
      await ready.promise
      await route.fulfill({
        body:
          JSON.stringify({
            kind: 'done',
            node: {
              ...current,
              title: '环面视角',
              en: 'Saturn',
              photo: '/space/rings.jpg',
              summary: '从环面侧面看，光环很薄。',
              facts: [],
              sections: [],
              questions: [{ angle: '机制', ask: '为什么环面这样薄？' }],
            },
          }) + '\n',
      })
    })
    const button = page.getByRole('button', { name: '追问' + ask, exact: true })
    const id = await button.evaluate((el) => el.parentElement.dataset.node)
    await button.click()
    await page.locator('.center .cover[aria-busy=true]').waitFor()
    assert.equal(await page.locator('.node.center').getAttribute('data-node'), id)
    await tapCard('h1')
    assert.equal(await page.getByRole('dialog').count(), 0)
    ready.resolve()
    await has('环面视角')
    await page.getByRole('dialog').getByRole('heading', { name: '环面视角', exact: true }).waitFor()
    await click('关闭')
    assert.ok((await page.locator('.answer-context').innerText()).includes(ask))
    assert.equal(await page.locator('.node.center').getAttribute('data-node'), id)
    await page.reload()
    await has('环面视角')
    await click('后退')
    await has('土星')
    await button.click()
    await has('环面视角')
    assert.equal(calls, 1)
    // A rejection must not create a node, get saved, or fall back to browser speech.
    const denied = (route) =>
      route.fulfill({ status: 403, json: { code: 'restricted', message: '无法查看' } })
    await page.unroute('**/api/explore')
    const rejectReady = Promise.withResolvers()
    await page.route('**/api/explore', async (route) => {
      await rejectReady.promise
      await denied(route)
    })
    const snapshot = () => page.evaluate(() => localStorage.getItem('atlas.space.v1'))
    const before = await snapshot()
    const toast = page.locator('.toast').filter({ hasText: '无法查看' })
    await page.locator('input').fill('受限测试样本')
    await page.keyboard.press('Enter')
    await page.locator('.center .cover[aria-busy=true]').waitFor()
    await tapCard('.hero')
    rejectReady.resolve()
    await toast.waitFor()
    await has('环面视角')
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal(await page.locator('input').inputValue(), '')
    assert.equal(await snapshot(), before)
    await toast.click()
    await page.route('**/api/dossier', denied)
    await tapCard('h1')
    await page.locator('.reader .unavailable').filter({ hasText: '无法查看' }).waitFor()
    assert.equal(await page.locator('.reader img,.reader video,.reader .reading').count(), 0)
    await click('关闭')
    await page.evaluate(() => {
      window.playbacks = 0
      if (window.speechSynthesis) window.speechSynthesis.speak = () => window.playbacks++
    })
    await page.route('**/api/speak', denied)
    await click('语音讲解')
    await toast.waitFor()
    assert.equal(await page.evaluate(() => window.playbacks), 0)
    await toast.click()
    // Restore a legacy board. Both the saved answer and its trail label must stay masked.
    const policy = await page.evaluate(() => {
      const space = JSON.parse(localStorage.getItem('atlas.space.v1'))
      const board = space.boards.find((b) => b.id === space.id)
      const policy = board.review.policy
      delete board.review
      localStorage.setItem('atlas.space.v1', JSON.stringify(space))
      return policy
    })
    const reviewReady = Promise.withResolvers()
    await page.route('**/api/review-saved', async (route) => {
      const { items } = route.request().postDataJSON()
      await reviewReady.promise
      await route.fulfill({
        json: { policy, hidden: items.flatMap((item, i) => (item.title === '环面视角' ? [i] : [])) },
      })
    })
    await page.reload()
    await page.locator('.review-screen').waitFor()
    assert.ok(!(await page.locator('body').innerText()).includes('环面视角'))
    reviewReady.resolve()
    await page.locator('.cover.unavailable').waitFor()
    await page.locator('.cover.unavailable').click()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await click('探索记录')
    assert.ok(!(await page.locator('body').innerText()).includes('环面视角'))
    await click('关闭')
    await click('后退')
    await has('土星')
    assert.equal(await button.count(), 0)
    assert.ok((await snapshot()).includes('环面视角'))
    await checkUpdates(page)
    console.log(width, 'px interaction OK')
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
