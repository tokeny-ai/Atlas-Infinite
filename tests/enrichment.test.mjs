import test from 'node:test'
import assert from 'node:assert/strict'
import { enrich, normalizeUpdate } from '../server/enrichment.mjs'
import { createModerator } from '../server/moderation.mjs'
import { applyUpdate } from '../src/enrichment.ts'

const story = {
  chapters: [
    { title: '土星环', body: '冰粒组成', picture: 0, caption: '原图' },
    { title: '探测', body: '环绕探测', caption: '' },
  ],
  timeline: [['2004年', '入轨', '开始环绕']],
}
const subject = {
  title: '土星',
  chapters: story.chapters.map((c) => ({ ...c, image: c.picture + 1 || 0 })),
  timeline: story.timeline,
  photos: ['环', '卫星'],
}
const signal = new AbortController().signal
const allow = { verdict: 'allow', omit: [] }
const block = { verdict: 'block', omit: [] }
const change = {
  chapter: { target: 1, title: '土星环', body: '冰块和细小颗粒组成', image: 0 },
  event: { target: 0, after: 0, date: '1997年', title: '发射', body: '开始旅程' },
}

test('multi-round edits preserve unrelated chapters, stable event ids and source images', async () => {
  const mod = createModerator({}, async () => allow)
  const first = await enrich({}, mod, subject, signal, async () => change)
  const after = applyUpdate(story, first, '补充物质构成')
  assert.equal(story.timeline.length, 1)
  assert.equal(after.chapters[0].picture, 0)
  assert.equal(after.chapters[0].caption, '原图')
  assert.equal(after.chapters[1], story.chapters[1])
  assert.deepEqual(after.eventIds, [1, 0])
  assert.deepEqual(after.changed, ['chapter-0', 'event-1'])
  const second = await enrich(
    {},
    mod,
    { ...subject, previous: after.previous, timeline: after.timeline },
    signal,
    async (_, input) => {
      assert.match(input.previous[0], /补充物质构成/)
      assert.equal(input.timeline[1][1], '2004年')
      return {
        chapter: { target: 0, title: '卫星', body: '土卫六有浓密大气', image: 2, caption: '土卫六' },
        event: { ...change.event, target: 2, date: '2004年', title: '抵达土星' },
      }
    }
  )
  const next = applyUpdate(after, second, '谈谈卫星')
  assert.equal(next.chapters.length, 3)
  assert.equal(next.chapters[2].picture, 1)
  assert.deepEqual(next.eventIds, [1, 0])
  assert.equal(next.timeline[1][1], '抵达土星')
  assert.equal(next.previous.length, 2)
})

test('invalid targets, duplicate chapters, unsupported URLs and reused photos are discarded', () => {
  const context = { chapters: [[1, '主题', '原文', 1]], timeline: [], photos: [[1, '可用']] }
  const patch = (chapter) => normalizeUpdate({ chapter }, context)
  assert.deepEqual(patch({ ...change.chapter, target: 5 }), {})
  assert.deepEqual(patch({ ...change.chapter, target: 0, title: '主题' }), {})
  assert.deepEqual(patch({ ...change.chapter, body: '原文' }), {})
  assert.deepEqual(patch({ ...change.chapter, body: 'https://example.org' }), {})
  assert.equal(patch({ ...change.chapter, target: 0, image: 1 }).chapter.picture, undefined)
  assert.equal(patch({ ...change.chapter, image: 2 }).chapter.picture, undefined)
  assert.deepEqual(normalizeUpdate({ event: { ...change.event, after: 2 } }, context), {})
})

test('unapproved suggestions and model updates never reach the reader', async () => {
  let written = 0
  const write = async () => {
    written++
    return change
  }
  const blocked = { status: 403, message: '无法查看' }
  await assert.rejects(
    enrich(
      {},
      createModerator({}, async () => block),
      subject,
      signal,
      write
    ),
    blocked
  )
  assert.equal(written, 0)
  const reviewer = createModerator({}, async (_, main) => (main.chapter ? block : allow))
  await assert.rejects(enrich({}, reviewer, subject, signal, write), blocked)
  assert.equal(written, 1)
  await assert.rejects(enrich({}, reviewer, subject, AbortSignal.abort(), write), { name: 'AbortError' })
  assert.equal(written, 1)
})
