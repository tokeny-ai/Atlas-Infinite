import test from 'node:test'
import assert from 'node:assert/strict'
import { selectSources, sourceURL, retrieve, searchKey, watchPage, encyclopedia } from '../server/sources.mjs'
import { checkReport, research, verify } from '../server/research.mjs'
import { reviewedStream, recheck } from '../server/reviewed-routes.mjs'
import { createModerator } from '../server/moderation.mjs'
import { applyUpdate } from '../src/enrichment.ts'

const signal = new AbortController().signal
const a = {
  url: 'https://www.fiction.edu.cn/topic?utm_source=x#1',
  title: '学校简介',
  content: '这所大学由校友于1921年创办。至今依然保留早期校园的原貌。',
}
const b = {
  url: 'https://science.example.gov.cn/report',
  title: '校史记载',
  content: '学校创办于1921年。校舍保存完好，图书馆是其最早的建筑之一。',
}
const duplicate = {
  ...a,
  url: 'https://dept.fiction.edu.cn/history',
  title: '官网',
  content: '同一学校的不同网站不能重复计数。还有这里的一些其他描述作为填充物。',
}
const config = { MODEL_API_KEY: 'unit-test-key' }

test('only accept public links from selected providers, group mirrors and preserve clean attribution', () => {
  for (const url of [
    'javascript:alert(1)',
    'file:///dev/null',
    'http://localhost',
    'http://127.1',
    'https://u:p@foo.cn',
    'https://baike.baidu.com.evil.org',
    'https://s.cn/?url=https://evil.org',
    'http://[::1]/',
    'http://fake.cn:9000',
    'https://www.wikipedia.org/',
  ])
    assert.equal(sourceURL(url), undefined)
  assert.equal(sourceURL('https://zh.wikipedia.org/wiki/Test', true).hostname, 'zh.wikipedia.org')
  const docs = selectSources([a, b, duplicate, { ...a, title: '转载', url: 'https://s.cn/news' }, null])
  assert.equal(docs.length, 2)
  assert.equal(docs[0].url, 'https://www.fiction.edu.cn/topic')
  assert.equal(docs[1].site, 'example.gov.cn')
  assert.equal(searchKey({ ...config, MODEL_BASE_URL: 'https://api.deepseek.com.fake.cn' }), undefined)
  assert.equal(
    searchKey({ ...config, MODEL_BASE_URL: 'https://provider.cn', DEEPSEEK_SEARCH_KEY: 'explicit' }),
    'explicit'
  )
})

test('two matching passages, no invented URLs, no unsupported digits and no false consensus', () => {
  const result = { docs: selectSources([a, b]), at: 10 }
  const units = { summary: '大学于1921年创办。', f0: '建校 · 1921年', f1: '建校 · 2021年' }
  const support = [
    [1, '这所大学由校友于1921年创办'],
    [2, '学校创办于1921年'],
    [1, a.content],
    [30, '拼凑引文'],
  ]
  const checked = checkReport(result, units, {
    checks: [
      { unit: 'summary', claim: units.summary, support, url: 'https://bad.invalid' },
      { unit: 'f0', claim: units.f0, support: [[1, '这是不存在的1921年的原文'], support[1]] },
      { unit: 'f1', claim: units.f1, support },
      { unit: 'bogus', claim: '额外内容', support },
    ],
  })
  assert.deepEqual(
    checked.checks.map((c) => c.status),
    ['multiple', 'single', 'unknown']
  )
  assert.equal(checked.checks[0].links.length, 2)
  assert.doesNotMatch(JSON.stringify(checked), /bad.invalid|拼凑|不存在|图书馆|额外内容/)
  const conflict = checkReport(result, units, { checks: [{ unit: 'f1', claim: units.f1, oppose: support }] })
  assert.equal(conflict.checks[0].status, 'conflict')
  assert.ok(conflict.checks[0].links.every((x) => x.against))
  const short = checkReport({ docs: selectSources([{ ...a, content: '', snippet: a.content }]) }, units, {
    checks: [{ unit: 'f0', claim: units.f0, support }],
  })
  assert.equal(short.checks[0].status, 'snippet')
  assert.equal(
    checkReport(result, units, { checks: [{ unit: 'f0', claim: '创建 · 1921年', support }] }).state,
    'unverified'
  )
  const compound = { summary: '大学于1921年创办，首任校长是张三' }
  assert.equal(
    checkReport(result, compound, { checks: [{ unit: 'summary', claim: compound.summary, support }] }).state,
    'unverified'
  )
})

test('fresh review uses new material, even for a cached subject, and checks input before lookup', async (t) => {
  let lookups = 0
  const conf = { ...config }
  const allow = createModerator({}, async () => ({ verdict: 'allow', omit: [] }))
  const block = createModerator({}, async () => ({ verdict: 'block', omit: [] }))
  const card = { title: '大学', summary: '大学于1921年创办。' }
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/search')) {
      lookups++
      return Response.json({ results: [a] })
    }
    if (url.endsWith('completions')) {
      const data = JSON.parse(JSON.parse(opts.body).messages[1].content)
      assert.equal(data.units.summary, card.summary)
      assert.equal(data.materials[0].body, a.content)
      const content = JSON.stringify({
        checks: [{ unit: 'summary', claim: card.summary, support: [[1, '这所大学由校友于1921年创办']] }],
      })
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
    }
    return new Response('limited', { status: 403 })
  })
  await assert.rejects(recheck(conf, block, card, signal), { status: 403 })
  assert.equal(lookups, 0)
  for (let round = 1; round <= 2; round++) {
    const report = await recheck(conf, allow, card, signal)
    assert.equal(lookups, round * 2)
    assert.equal(report.checks[0].status, 'single')
  }
})

test('cn defaults never require overseas sites, one provider can fail and only successful lookups are cached', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url)
    if (url.includes('qianfan.baidubce.com')) {
      assert.equal(options.headers.Authorization, 'Bearer baidu')
      assert.equal(JSON.parse(options.body).messages[0].content, '学校简介')
      return Response.json({ references: [a, b] })
    }
    if (url.includes('api.deepseek.com')) {
      assert.equal(options.headers.Authorization, 'Bearer unit-test-key')
      return new Response('', { status: 429 })
    }
    throw Error('unreachable')
  })
  const conf = { ...config, QIANFAN_SEARCH_KEY: 'baidu' }
  const run = () =>
    retrieve(conf, '学校简介', '学校', signal, () => {
      throw Error('foreign request')
    })
  assert.equal((await run()).docs.length, 2)
  assert.equal((await run()).docs.length, 2)
  assert.equal(requests.length, 4)
  assert.ok(
    requests.every((s) => /^(api.deepseek.com|baike.so.com|qianfan.baidubce.com)$/.test(new URL(s).hostname))
  )
  assert.equal((await retrieve(config, '缺少资料', '', signal)).state, 'unavailable')
  assert.equal((await retrieve(config, '缺少资料', '', signal)).state, 'unavailable')
  assert.equal(requests.length, 6)
  await assert.rejects(retrieve(config, '学校简介', '学校', AbortSignal.abort()), { name: 'AbortError' })
})

test('full explore uses reviewed evidence and keeps the graph usable when all sources fail', async (t) => {
  const guard = createModerator({}, async (_, main, extras) => ({
    verdict: 'allow',
    omit: extras.flatMap((v, i) => (v.title === b.title ? [i] : [])),
  }))
  const seen = []
  let offline = false
  const stream = (value) =>
    new Response(
      'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) } }] }) + '\n\n'
    )
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const host = new URL(url).hostname
    seen.push(host)
    if (url.endsWith('completions')) {
      const args = JSON.parse(JSON.parse(opts.body).messages[1].content)
      if (args.request) return stream({ query: '大学 学校简介', term: '大学' })
      if (args.units)
        return stream({
          checks: [
            { unit: 'summary', claim: '大学于1921年创办', support: [[1, '这所大学由校友于1921年创办']] },
          ],
        })
      if (args.materials.length !== (offline ? 0 : 1) || args.materials.some((doc) => doc.title === b.title))
        throw Error('Unexpected draft input')
      return stream({ title: '大学', summary: '大学于1921年创办。', related: [{ title: '校园' }] })
    }
    if (offline || host === 'baike.so.com') throw Error('timeout')
    return Response.json({ results: [a, b] })
  })
  const run = async () =>
    (
      await reviewedStream(
        { ...config },
        guard,
        '/api/explore',
        { query: '学校是何时创办的？', angle: '历史', current: { title: '大学' } },
        signal
      )
    )[0].node
  const page = await run()
  assert.equal(page.research.state, 'matched')
  assert.equal(page.research.sources.length, 1)
  assert.doesNotMatch(JSON.stringify(page), /校史记载|原貌/)
  offline = true
  const fallback = await run()
  assert.equal(fallback.research.state, 'unavailable')
  assert.equal(fallback.related[0].title, '校园')
  assert.ok(seen.every((host) => ['baike.so.com', 'api.deepseek.com'].includes(host)))
})

test('search failures, private input and invalid verifier output never become proof', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    throw Error('network offline')
  })
  const skipped = await research(config, { subject: '测试大学', request: '告诉我他的私人电话' }, signal)
  assert.equal(skipped.state, 'skipped')
  assert.equal(calls, 0)
  const empty = await verify(
    config,
    { docs: [], state: 'unavailable' },
    '大学',
    { f0: '时间 · 1921年' },
    signal
  )
  assert.equal(empty.state, 'unavailable')
  assert.equal(calls, 0)
  const failed = await verify(config, { docs: selectSources([a]) }, '大学', { f0: '时间 · 1921年' }, signal)
  assert.equal(failed.state, 'unverified')
  assert.equal(failed.checks[0].status, 'unknown')
  assert.equal(calls, 1)
})

test('360 verification page and cross-origin redirects are discarded, video links require watch IDs', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return new Response(null, { status: 302, headers: { location: 'https://private.invalid/doc/123.html' } })
  })
  assert.equal(await encyclopedia('大学', signal), null)
  assert.equal(calls, 1)
  assert.equal(
    watchPage({ url: 'https://www.bilibili.com/video/BV1234567890/?from=feed', title: '<em>片名</em>' })
      .source,
    'https://www.bilibili.com/video/BV1234567890/'
  )
  assert.equal(
    watchPage({ url: 'https://tv.cctv.com/2021/02/20/VIDEabc123.shtml', title: '视频' }).platform,
    '央视网'
  )
  assert.equal(watchPage({ url: 'https://tv.cctv.com/other', title: '首页' }), undefined)
  assert.equal(
    watchPage({ url: 'https://bilibili.com.evil.cn/video/BV1234567890', title: '伪造' }),
    undefined
  )
})

test('check the output report as well as the question, never publish an unreviewed quotation', async () => {
  const guard = createModerator({}, async (_, main) => ({
    verdict: main?.research ? 'block' : 'allow',
    omit: [],
  }))
  await assert.rejects(
    reviewedStream(config, guard, '/api/explore', { query: '城市' }, signal, async (_, __, send) =>
      send({
        kind: 'done',
        node: { title: '城市', related: [], research: { checks: [{ claim: 'restricted' }] } },
      })
    ),
    { status: 403 }
  )
})
test('replacing a chapter invalidates its old check and timeline insertions use stable identifiers', () => {
  const report = (keys) => ({ state: 'matched', sources: [], checks: keys.map((key) => ({ key })) })
  const story = {
    chapters: [{ title: 'A', body: '旧' }],
    timeline: [['过去', '事件', '说明']],
    research: report(['c0', 't0']),
  }
  const next = applyUpdate(
    story,
    {
      chapter: { target: 1, title: 'A', body: '新' },
      event: { target: 0, after: 0, row: ['之前', '事件', '说明'] },
      research: report(['chapter', 'event']),
    },
    '更新'
  )
  assert.deepEqual(
    next.research.checks.map((c) => c.key),
    ['t0']
  )
  assert.deepEqual(
    next.revisions[0].checks.map((c) => c.key),
    ['c0', 't1']
  )
  assert.deepEqual(next.eventIds, [1, 0])
  const last = applyUpdate(next, { chapter: { target: 1, title: 'A', body: '再改' } }, '改写')
  assert.deepEqual(
    last.revisions[0].checks.map((c) => c.key),
    ['t1']
  )
})
