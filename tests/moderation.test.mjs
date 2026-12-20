import test from 'node:test'
import assert from 'node:assert/strict'
import { createModerator, POLICY } from '../server/moderation.mjs'
import { reviewedStream, reviewedFeature, questions, thumbnail } from '../server/reviewed-routes.mjs'
import { sample } from '../server/catalog.mjs'
import { active, addPage, blank, find, inquiries } from '../src/graph.ts'
import { displayBoard, keepOriginals, requireReview, safeName } from '../src/review.ts'

const signal = new AbortController().signal
const allow = { verdict: 'allow', omit: [] }
const block = { verdict: 'block', omit: [] }
const forbidden = { status: 403, code: 'restricted', message: '无法查看' }
const unavailable = { status: 503, code: 'review_unavailable' }
const review = (fn) => createModerator({}, async (_, main, extras) => fn(main, extras))

test('all open endpoints check the request before retrieval, generation or synthesis', async () => {
  let executions = 0
  const guard = review(() => block)
  const payload = { query: '测试问题', title: '测试标题' }
  for (const path of ['/api/explore', '/api/dossier']) {
    await assert.rejects(
      reviewedStream({}, guard, path, payload, signal, () => executions++),
      forbidden
    )
  }
  await assert.rejects(questions({}, guard, payload, signal), forbidden)
  await assert.rejects(guard.speak('测试语音', signal), forbidden)
  for (const path of ['/api/reference', '/api/illustrations']) {
    await assert.rejects(thumbnail(guard, path, payload, signal), forbidden)
  }
  assert.equal(executions, 0)
})

test('private drafts and unsafe answers never reach either stream', async () => {
  const guard = review((main) => (main?.query ? allow : block))
  for (const path of ['/api/explore', '/api/dossier']) {
    await assert.rejects(
      reviewedStream({}, guard, path, { query: '允许' }, signal, (_, __, send) => {
        send({ kind: 'draft', summary: '私有草稿' })
        send({ kind: 'writing', story: {} })
        send({ kind: 'gallery', images: [{ caption: '配图' }] })
        if (path === '/api/explore') send({ kind: 'done', node: { title: '测试', related: [] } })
        else send({ kind: 'story', story: { chapters: [], timeline: [['时间', '事件', '内容']] } })
      }),
      forbidden
    )
  }
})

test('omit unrelated restricted tiles and questions, keep approved text and exact speech only', async () => {
  const guard = review((main, extras) =>
    main?.speech ? block : { verdict: 'allow', omit: extras.length ? [1, 2] : [] }
  )
  const events = await reviewedStream({}, guard, '/api/explore', { query: '测试' }, signal, (_, __, send) => {
    send({ kind: 'draft', summary: '私有草稿' })
    send({
      kind: 'done',
      node: {
        title: '主题',
        say: '已通过',
        related: [{ title: '一' }, { title: '二' }],
        questions: [{ ask: '三' }, { ask: '四' }],
      },
    })
  })
  assert.deepEqual(events, [
    {
      kind: 'done',
      node: { title: '主题', say: '已通过', related: [{ title: '一' }], questions: [{ ask: '四' }] },
    },
  ])
  await guard.speak('已通过', signal)
  await assert.rejects(guard.speak('已通过。另加一句', signal), forbidden)
})

test('dropping media also removes stale captions and remaps chapter pictures', async () => {
  const guard = review((main, extras) => {
    assert.equal(extras[0].file, '取舍.jpg')
    assert.equal(extras[2].label, '视频标题')
    return { verdict: 'allow', omit: [0, 2] }
  })
  const [gallery, clips, part] = await reviewedFeature(
    guard,
    [
      { kind: 'gallery', images: [{ url: 'https://example.org/取舍.jpg' }, { caption: '保留' }] },
      { kind: 'clips', videos: [{ label: '视频标题' }, { label: '通过' }] },
      {
        kind: 'story',
        story: {
          chapters: [
            { picture: 0, caption: '原图' },
            { picture: 1, caption: '保留' },
          ],
        },
      },
      { kind: 'end', status: 'ready' },
    ],
    signal
  )
  assert.deepEqual(gallery.images, [{ caption: '保留' }])
  assert.deepEqual(clips.videos, [{ label: '通过' }])
  assert.deepEqual(part.story.chapters, [
    { picture: undefined, caption: '' },
    { picture: 0, caption: '保留' },
  ])
})

test('direct credentials are kept out of the model and omission indices use the original order', async () => {
  let calls = 0
  const guard = review((main, extras) => {
    calls++
    assert.deepEqual(extras, ['保留', '隐藏'])
    return { verdict: 'allow', omit: [1] }
  })
  const secret = 'sk-' + 'x'.repeat(32)
  await assert.rejects(guard.check({ query: secret }), forbidden)
  assert.equal(calls, 0)
  assert.deepEqual(await guard.list([secret, '保留', '隐藏']), ['保留'])
  assert.deepEqual(await guard.list(['保留', '隐藏', secret]), ['保留'])
  assert.equal(calls, 1)
})

test('malformed or unavailable review never exposes data and cancellation is respected', async () => {
  for (const reply of [
    null,
    {},
    'allow',
    { verdict: 'allow', omit: [9] },
    { verdict: 'allow', omit: [0.1] },
    { verdict: 'allow', omit: ['0'] },
  ]) {
    await assert.rejects(review(() => reply).check({}, ['one']), unavailable)
  }
  await assert.rejects(createModerator({}).check({ query: '开放问题' }), unavailable)
  await assert.rejects(
    review(() => {
      throw Error('upstream')
    }).check({ query: '问' }),
    unavailable
  )
  await assert.rejects(review(() => allow).check({}, [], AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(requireReview(Response.json({}, { status: 403 })), {
    blocked: true,
    message: '无法查看',
  })
  await assert.rejects(requireReview(Response.json({ code: 'review_unavailable' }, { status: 503 })), {
    blocked: false,
  })
})

test('bundled pages and prompts work offline, edited content requires review', async () => {
  const guard = createModerator({})
  const [{ node }] = await reviewedStream({}, guard, '/api/explore', { query: '土星' }, signal)
  const { angle, ask: query } = node.questions[0]
  const [{ node: answer }] = await reviewedStream(
    {},
    guard,
    '/api/explore',
    { angle, query, current: node },
    signal
  )
  assert.ok(answer.summary)
  const board = addPage(blank(), node, '土星')
  const saved = Object.values(board.nodes).map(
    ({ title, en, hint, photo, rel, question, inquiry, page }) => ({
      title,
      en,
      hint,
      photo,
      rel,
      question,
      inquiry,
      page,
    })
  )
  assert.deepEqual(await guard.saved(JSON.parse(JSON.stringify(saved)), signal), [])
  await assert.rejects(guard.saved([{ ...saved[0], hint: '未审核' }], signal), unavailable)
  await assert.rejects(guard.saved([{ ...saved[1], rel: '未审核' }], signal), unavailable)
})

test('old boards mask restricted nodes, titles and answers while retaining local originals', () => {
  const b = addPage(blank(), sample('土星'), '土星')
  const q = inquiries(b)[0]
  const raw = addPage(b, { ...sample('土星'), title: '特殊词条' }, q.title, q.id, q.inquiry)
  raw.review = { policy: POLICY, hidden: [q.id] }
  const view = displayBoard(raw, POLICY)
  assert.equal(active(view).title, '无法查看')
  assert.equal(find(view, '特殊词条'), undefined)
  assert.ok(inquiries({ ...view, at: 0 }).every((n) => n.inquiry))
  assert.ok(!view.nodes['土星'].page.questions.some((item) => item.ask === q.title))
  assert.deepEqual(keepOriginals(view, raw), raw)
  raw.review.hidden.push('土星')
  assert.equal(safeName(raw, POLICY), '无法查看')
  assert.equal(safeName(raw, 'other'), '待检查的画布')
})
