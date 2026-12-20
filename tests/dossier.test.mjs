import test from 'node:test'
import assert from 'node:assert/strict'
import { articleMedia, matchingClips, selectClips, normalizeStory, dossier } from '../server/dossier.mjs'

const base = '//upload.wikimedia.org/wikipedia/commons/1/12/'
test('gallery retains source metadata and uses only public media paths from the wiki', () => {
  const { images, videos } = articleMedia([
    { title: 'File:A.jpg', type: 'image', caption: { text: 'A' }, srcset: [{ src: base + 'A.jpg?utm=1' }] },
    { title: 'File:Unknown.png', type: 'image', srcset: [{ src: 'https://fake.invalid/test.png' }] },
    { title: 'File:Decoration.png', type: 'image', showInGallery: false, srcset: [{ src: base + 'd.png' }] },
    {
      title: 'File:Video.ogv',
      type: 'video',
      sources: [
        { url: base + 'demo.mpd' },
        { url: base + 'small.240p.webm' },
        { url: base + 'good.480p.webm' },
      ],
    },
  ])
  assert.deepEqual(
    images.map((i) => i.url),
    ['https:' + base + 'A.jpg']
  )
  assert.equal(videos.length, 1)
  assert.equal(videos[0].url, 'https:' + base + 'good.480p.webm')
  assert.ok(images[0].source.startsWith('https://commons.wikimedia.org/wiki/'))
})
test('film selection can discard same-name subjects and cannot invent source URLs', () => {
  const videos = matchingClips(
    ['Apollo 11 landing', 'Spacecraft Apollo 11 model', 'Unrelated'].map((title) => ({
      title: 'File:' + title + '.webm',
      videoinfo: [{ url: base + encodeURIComponent(title) + '.webm', duration: 93 }],
    })),
    'Apollo 11'
  )
  assert.equal(videos.length, 2)
  const picks = selectClips(videos, [
    [1, '登月', 'file:///private'],
    [3, '伪造'],
    [0, '跳过'],
    ['2', '无效'],
  ])
  assert.deepEqual(picks, [{ ...videos[0], label: '登月' }])
})
test('multiple streamed envelopes preserve valid rows, suppress invented media and deduplicate figures', () => {
  const story = normalizeStory(
    [
      { kind: '人物', timeline: [null, ['1986', '转折', '说明'], ['', '缺少日期', '说明']] },
      {
        chapters: [
          ['一', '内容', 1, '原图'],
          ['二', '内容', '1', '重复'],
          ['三', '内容', 99, '不存在'],
          ['四', '内容', 'https://example.invalid', '链接'],
        ],
      },
    ],
    1
  )
  assert.equal(story.timeline.length, 1)
  assert.equal(story.type, '人物')
  assert.deepEqual(
    story.chapters.map((c) => c.picture),
    [0, undefined, undefined, undefined]
  )
})
test('without a model private terms make no public media requests and retain baseline reading', async () => {
  const events = []
  await dossier({}, { title: '邮箱地址' }, (e) => events.push(e), new AbortController().signal)
  assert.deepEqual(events, [
    { kind: 'clips', videos: [] },
    { kind: 'end', status: 'offline' },
  ])
})
