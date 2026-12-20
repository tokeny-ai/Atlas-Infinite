import { sample, sampleAnswer } from './catalog.mjs'
import { dossier } from './dossier.mjs'
import { explore, questionsFor, reference, images, wikiSource } from './knowledge.mjs'
import { research, verify, overviewUnits } from './research.mjs'
import { ReviewError } from './moderation.mjs'

function filename(url) {
  if (!url) return ''
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop()).slice(0, 240)
  } catch {
    return ''
  }
}
const mediaText = (m) => ({ caption: m.caption, label: m.label, file: filename(m.url) })

export async function thumbnail(guard, path, topic, signal, config = {}) {
  await guard.topic(topic, signal)
  const { title, en, hint } = topic
  if (path === '/api/illustrations') {
    const results = await images(title, hint, config.hybrid)
    const hidden = await guard.check(
      null,
      results.map((i) => ({ title: i.title, file: filename(i.url) })),
      signal
    )
    return results.filter((_, i) => !hidden.has(i)).map(({ url, source }) => ({ url, source }))
  }
  if (!config.hybrid) return null
  const ref = await reference(title, en)
  if (!ref) return null
  // The client only needs the thumbnail and credit, never a raw, unreviewed encyclopedia extract.
  await guard.check({ title: ref.title, file: filename(ref.photo) }, [], signal)
  return { title: ref.title, name: ref.name, url: ref.url, photo: ref.photo }
}

export async function questions(config, guard, body, signal) {
  const local = typeof body.title === 'string' && sample(body.title)
  if (local && local.summary === body.summary) return local.questions
  await guard.check(body, [], signal)
  const raw = await questionsFor(config, body, signal)
  const safe = await guard.list(raw, signal)
  if (raw.length && !safe.length) throw new ReviewError(true)
  return safe
}

// Recheck the visible card as-is, including cards saved before sources were available.
export async function recheck(config, guard, body, signal) {
  const text = (s, n) => (typeof s === 'string' ? s.trim().slice(0, n) : '')
  const title = text(body.title, 80)
  const question = text(body.question, 240)
  const fields = {
    summary: text(body.summary, 280),
    say: text(body.say, 180),
    facts: Array.isArray(body.facts)
      ? body.facts.slice(0, 3).map((pair) => [text(pair?.[0], 18), text(pair?.[1], 38)])
      : [],
  }
  if (!title || !fields.summary) throw Error('Missing article')
  await guard.check({ title, question, ...fields }, [], signal)
  const result = await research(
    config,
    { subject: title, request: question === title ? '' : question, fresh: true },
    signal,
    wikiSource,
    guard
  )
  const report = await verify(config, result, title, overviewUnits(fields), signal)
  await guard.check({ title, report }, [], signal)
  return report
}

export async function reviewedFeature(guard, events, signal) {
  const gallery = events.find((e) => e.kind === 'gallery')
  const clips = events.find((e) => e.kind === 'clips')
  const story = events.find((e) => e.kind === 'story')?.story
  const pictures = gallery?.images || [],
    videos = clips?.videos || []
  const omit = await guard.check(story || null, [...pictures, ...videos].map(mediaText), signal)
  const indices = new Map()
  const images = pictures.filter((_, i) => {
    if (omit.has(i)) return false
    indices.set(i, indices.size)
    return true
  })
  const safe = []
  if (gallery) safe.push({ ...gallery, images })
  if (clips) safe.push({ ...clips, videos: videos.filter((_, i) => !omit.has(i + pictures.length)) })
  if (story) {
    const chapters = story.chapters.map((c) => {
      const picture = indices.get(c.picture)
      return { ...c, picture, caption: picture === undefined ? '' : c.caption }
    })
    safe.push({ kind: 'story', story: { ...story, chapters } })
  }
  safe.push(events.find((e) => e.kind === 'end') || { kind: 'end', status: 'failed' })
  return safe
}

// Buffer private model drafts. Only the checked, final representation may cross the HTTP boundary.
export async function reviewedStream(
  config,
  guard,
  path,
  body,
  signal,
  run = path === '/api/explore' ? explore : dossier
) {
  const isPage = path === '/api/explore'
  if (isPage && !body.angle && typeof body.query === 'string') {
    const local = sample(body.query.trim())
    if (local) return [{ kind: 'done', node: local }]
  }
  if (isPage && body.angle && !config.MODEL_API_KEY) {
    const local = sampleAnswer(body.current?.title, body.query)
    if (local) return [{ kind: 'done', node: local }]
  }
  if (!isPage && !config.MODEL_API_KEY && typeof body.title === 'string' && sample(body.title))
    return [{ kind: 'end', status: 'offline' }]
  await guard.check(body, [], signal)
  const events = []
  await run(
    config,
    body,
    (e) => {
      if (['done', 'story', 'gallery', 'clips', 'end'].includes(e.kind)) events.push(e)
    },
    signal,
    guard
  )
  signal.throwIfAborted()
  if (!isPage) return reviewedFeature(guard, events, signal)
  const done = events.find((e) => e.kind === 'done')
  if (!done) return [{ kind: 'error', message: '暂时无法回答，请稍后重试。' }]
  const node = await guard.page(done.node, signal)
  return [{ kind: 'done', node }]
}
