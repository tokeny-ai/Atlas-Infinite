import assert from 'node:assert/strict'

// Run in each existing viewport, using an already opened safe card.
export async function checkUpdates(page) {
  const first = Promise.withResolvers(),
    manual = Promise.withResolvers()
  const initial = Promise.withResolvers()
  const releasePhoto = Promise.withResolvers()
  await page.route('**/space/titan.jpg?slow', async (route) => {
    await releasePhoto.promise
    await route.continue()
  })
  const submissions = []
  const chapter = (i) => ({
    title: '专题第' + i + '节',
    body: '观察土星环中不同颗粒的运动速度，能够理解轨道半径和周期之间的关系。'.repeat(8),
    caption: '',
  })
  const original = Array.from({ length: 6 }, (_, i) => chapter(i + 1))
  const longTimeline = Array.from({ length: 6 }, (_, i) => [
    String(i + 1),
    '第' + (i + 1) + '个阶段',
    '探测记录'.repeat(12),
  ])
  await page.route('**/api/dossier', async (route) => {
    await initial.promise
    await route.fulfill({
      body:
        [
          {
            kind: 'gallery',
            images: [{ url: '/space/titan.jpg?slow', source: 'https://science.nasa.gov/', caption: '图一' }],
          },
          { kind: 'clips', videos: [] },
          { kind: 'story', story: { timelineTitle: '探测', timeline: longTimeline, chapters: original } },
          { kind: 'end', status: 'ready', canEnrich: true },
        ]
          .map((v) => JSON.stringify(v))
          .join('\n') + '\n',
    })
  })
  await page.route('**/api/dossier/enrich', async (route) => {
    submissions.push(route.request().postDataJSON())
    if (submissions.length === 1) {
      await first.promise
      return route.fulfill({
        json: {
          chapter: {
            target: 1,
            title: '首次扩写',
            body: '资料扩展'.repeat(110),
            picture: 0,
            caption: '图一',
          },
          event: { target: 0, after: 0, row: ['更早', '前情', '早期记录'.repeat(20)] },
        },
      })
    }
    if (submissions.length === 2) {
      await manual.promise
      return route.fulfill({ json: { chapter: { target: 0, title: '新补充', body: '一段例子'.repeat(80) } } })
    }
    if (submissions.length === 3)
      return route.fulfill({ json: { chapter: { target: 7, title: '新补充修订', body: '完整的新解释' } } })
    return route.fulfill({ status: 403, json: { code: 'restricted' } })
  })
  const reader = page.getByRole('dialog')
  const pos = async (el) => (await el.boundingBox()).y
  const align = async (el) =>
    el.evaluate((e) => {
      const root = e.closest('.reader')
      root.scrollTop += e.getBoundingClientRect().top - root.getBoundingClientRect().top - 140
    })
  const steady = async (el, y) => {
    const delta = Math.abs((await pos(el)) - y)
    assert.ok(delta < 2, 'anchor moved ' + delta + ' px from ' + y + ' to ' + (await pos(el)))
    return delta
  }
  const input = page.getByRole('textbox', { name: '补充方向' })
  await page.locator('.cover .hero').click()
  const link = page.locator('[data-anchor="links"]')
  await link.waitFor()
  await align(link)
  const before = await pos(link)
  initial.resolve()
  await input.waitFor()
  const initialShift = await steady(link, before)
  await page.getByRole('button', { name: '停止补充' }).waitFor()
  // The reader scrolls while the request is running. Capture their latest position.
  const active = page.locator('[data-anchor="chapter-3"] p').first()
  await align(active)
  const y = await pos(active)
  first.resolve()
  await page.getByRole('button', { name: '查看更新' }).waitFor()
  const autoShift = await steady(active, y)
  assert.equal(await reader.locator('.chronology li').count(), 7)
  assert.equal(await reader.locator('.chapter figure').count(), 1)
  releasePhoto.resolve()
  await page.locator('.portrait img').evaluate((image) => image.decode())
  const mediaShift = await steady(active, y)
  assert.ok(await reader.evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.equal(submissions.length, 1)
  await input.fill('补充一个例子')
  await input.press('Enter')
  await page.getByRole('button', { name: '停止补充' }).waitFor()
  const end = await pos(active)
  await steady(active, y)
  manual.resolve()
  await page.getByRole('button', { name: '查看更新' }).waitFor()
  assert.equal(submissions[1].request, '补充一个例子')
  assert.ok(submissions[1].reading.includes('专题第4节'))
  assert.equal(submissions[1].chapters[0].title, '首次扩写')
  const appendShift = await steady(active, end)
  await input.fill('把上个例子改得更好理解')
  await input.press('Enter')
  await page.getByRole('button', { name: '查看更新' }).waitFor()
  assert.ok(submissions[2].previous.at(-1).includes('补充一个例子'))
  await steady(active, end)
  await page.getByRole('button', { name: '查看更新' }).click()
  await page.getByText('完整的新解释').waitFor()
  assert.ok((await pos(page.getByText('完整的新解释'))) < page.viewportSize().height)
  await input.fill('受限测试')
  await input.press('Enter')
  await reader.locator('.revision-notice').filter({ hasText: '无法查看' }).waitFor()
  assert.equal(await input.inputValue(), '')
  assert.equal(await reader.locator('.chapter').count(), 7)
  await reader.getByRole('button', { name: '关闭' }).click()
  await page.locator('.cover .hero').click()
  await page.getByText('完整的新解释').waitFor()
  assert.equal(submissions.length, 4)
  await reader.getByRole('button', { name: '关闭' }).click()
  console.log('Reader shift in px', { initialShift, autoShift, mediaShift, appendShift })
}
