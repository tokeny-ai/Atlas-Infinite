import test from 'node:test'
import assert from 'node:assert/strict'
import {
  active,
  addPage,
  blank,
  find,
  visit,
  neighbors,
  layout,
  zoom,
  fit,
  focusView,
  inquiries,
} from '../src/graph.ts'
import { sample } from '../server/catalog.mjs'
import {
  normalize,
  normalizeQuestions,
  explore,
  questionsFor,
  parseModelResult,
} from '../server/knowledge.mjs'
import { existsSync } from 'node:fs'
const seed = () => addPage(blank(), sample('土星'), '土星')
test('accept minor model JSON errors but never commit a truncated answer', () => {
  assert.deepEqual(parseModelResult('{"questions":[["观测","光环为什么会消失？"],],}').questions, [
    ['观测', '光环为什么会消失？'],
  ])
  assert.throws(() => parseModelResult('{"questions":[["观测","光环为'))
})
test('a suggested question has no side effects and only an answer becomes a graph node', () => {
  const b = seed()
  const original = structuredClone(b)
  for (const lens of ['mixed', 'topics', 'questions']) {
    const view = focusView(b, lens)
    const points = layout(view.board, false, false, view.ring)
    assert.equal(points.size, 7)
    const questionCount = [...points.keys()].filter((id) => view.board.nodes[id].inquiry).length
    assert.equal(questionCount, lens === 'topics' ? 0 : lens === 'questions' ? 6 : 3)
  }
  assert.deepEqual(b, original)
  const n = inquiries(b)[0]
  const answer = { ...sample('土星'), summary: '关于光环的回答' }
  const next = addPage(b, answer, n.title, n.id, n.inquiry)
  assert.equal(active(next).id, n.id)
  assert.equal(find(next, 'Saturn').id, '土星')
  assert.equal(find(next, '土星').page.summary, active(b).page.summary)
  assert.equal(next.edges.find((e) => e.to === n.id).rel, n.inquiry.angle)
  assert.notEqual(inquiries(next)[0].id, n.id)
  const back = visit(next, '土星')
  assert.equal(inquiries(back)[0].page.summary, answer.summary)
  assert.equal(layout(back, true).size, 8)
})
test('question normalization limits length and deduplicates both questions and angles', () => {
  const good = ['观察', '为什么这里可以看见光环？']
  const normalized = normalizeQuestions([
    null,
    good,
    ['证据', '为什么这里可以看见光环?'],
    ['观察', '这个角度有什么不同'],
    ['形成', '长'.repeat(40)],
    ['历史', '何时第一次观测到它'],
  ])
  assert.deepEqual(normalized, [
    { angle: good[0], ask: good[1] },
    { angle: '历史', ask: '何时第一次观测到它？' },
  ])
  assert.deepEqual(normalizeQuestions({}), [])
})
test('old pages stay reachable and local question prompts work offline', async () => {
  const b = seed()
  delete active(b).page.questions
  assert.equal(focusView(b, 'mixed').board, b)
  const signal = new AbortController().signal
  for (const n of Object.values(b.nodes)) {
    const page = sample(n.title)
    const questions = await questionsFor({}, { title: n.title, summary: page.summary }, signal)
    assert.ok(questions.length >= 3)
    for (const { angle, ask } of questions) {
      const events = []
      await explore({}, { query: ask, angle, current: page }, (e) => events.push(e), signal)
      const answer = events.at(-1).node
      assert.ok(answer.summary && answer.say && answer.related.length)
    }
  }
  const events = []
  await explore(
    {},
    { query: '未收录的问题？', angle: '证据', current: sample('土星') },
    (e) => events.push(e),
    signal
  )
  assert.equal(events[0].kind, 'error')
})
test('seed constellation has complete offline entries', () => {
  const board = seed()
  assert.equal(Object.keys(board.nodes).length, 7)
  for (const t of Object.values(board.nodes)) {
    const page = sample(t.en)
    assert.equal(page.title, t.title)
    assert.ok(existsSync('public' + page.photo))
    assert.ok(page.say && page.sections.length >= 2)
    assert.ok(page.related.length === 6)
  }
})
test('walking two paths to a shared node keeps both edges without duplicating pages', () => {
  let b = seed()
  for (const title of ['土卫二', '土星环', '卡西尼号']) {
    b = addPage(b, sample(title), title, find(b, title).id)
  }
  assert.equal(new Set(b.edges.map((e) => [e.from, e.to].sort().join('|'))).size, b.edges.length)
  assert.ok(neighbors(b, '土星环').includes('土卫二'))
  const back = { ...b, at: 1 }
  const branched = visit(back, '土星')
  assert.deepEqual(branched.path, ['土星', '土卫二', '土星'])
  assert.ok(branched.nodes['卡西尼号'].page)
  assert.ok(branched.recent.includes('卡西尼号'))
  assert.equal(find(branched, 'ENceladus。').id, '土卫二')
})
test('opening a remote suggestion keeps its original links', () => {
  const seedBoard = seed()
  const b = addPage(seedBoard, sample('土卫六'), '土卫六', '土卫六')
  const suggestion = b.nodes['惠更斯号']
  const previous = visit(b, '土星')
  const next = addPage(
    previous,
    { ...sample('土卫六'), title: '惠更斯号', related: [] },
    suggestion.title,
    suggestion.id
  )
  assert.deepEqual(neighbors(next, '惠更斯号'), ['土卫六'])
  assert.equal(layout(next, true).size, Object.keys(next.nodes).length)
})
test('follow-up reusing the topic name does not overwrite the parent', () => {
  const b = seed()
  const page = { ...active(b).page, summary: '新的解释' }
  const next = addPage(b, page, '为什么是这样？')
  assert.equal(next.nodes['土星'].page.summary, active(b).page.summary)
  assert.equal(active(next).page.summary, '新的解释')
  assert.ok(neighbors(next, '土星').includes(active(next).id))
})
test('all points reachable and distinct through cycles and wide graphs', () => {
  let b = seed()
  for (const x of ['土卫六', '土星环', '土卫二', '木星', '卡西尼号', '六边形风暴'])
    b = addPage(b, sample(x), x, find(b, x).id)
  for (const all of [true, false])
    for (const compact of [true, false]) {
      const p = layout(b, all, compact)
      assert.equal(p.size, Object.keys(b.nodes).length)
      const entries = [...p]
      for (let i = 0; i < entries.length; i++)
        for (let j = 0; j < i; j++) {
          const a = entries[i][1],
            c = entries[j][1]
          assert.ok(Math.abs(a.x - c.x) >= 200 || Math.abs(a.y - c.y) >= 134)
        }
      const view = fit(p, 1440, 900)
      for (const { x, y } of p.values()) {
        assert.ok(Math.abs(x * view.scale + view.x) + 100 * view.scale <= 720)
        assert.ok(Math.abs(y * view.scale + view.y) + 67 * view.scale <= 450)
      }
    }
})
test('zoom keeps the indicated point in place', () => {
  const focus = { x: 150, y: -167 },
    v = { x: 42, y: 129, scale: 1 }
  const next = zoom(v, focus, 1.6)
  for (const key of ['x', 'y'])
    assert.ok(Math.abs((focus[key] - v[key]) * next.scale + next[key] - focus[key]) < 0.01)
})
test('generated data cannot inject URLs or overwrite prototype keys', () => {
  const n = normalize({
    title: 'constructor',
    summary: 'text',
    photo: 'https://invalid/',
    source: { url: 'file://host' },
    related: [
      { title: '__proto__' },
      { title: 'x', photo: 'file://private' },
      { title: 'x' },
      { title: 'constructor' },
    ],
  })
  assert.equal(n.related.length, 2)
  assert.ok(!n.source && !n.photo && !n.related[1].photo)
  const b = addPage(blank(), n, 'test')
  assert.equal(Object.keys(b.nodes).length, 3)
  assert.equal(active(b).title, 'constructor')
  assert.equal({}.title, undefined)
})
test('sample exploration needs no key or upstream calls', async () => {
  const events = []
  await explore({}, { query: 'Saturn' }, (ev) => events.push(ev), new AbortController().signal)
  assert.equal(events[0].node.title, '土星')
  assert.equal(events[0].kind, 'done')
})
test('short lists use both sides and remain vertically balanced', () => {
  const b = seed()
  for (let n = 1; n <= 6; n++) {
    const subset = { ...b, edges: b.edges.slice(0, n) }
    const nodes = [...layout(subset).values()].slice(1)
    assert.equal(
      nodes.reduce((sum, p) => sum + p.y, 0),
      0
    )
  }
})
