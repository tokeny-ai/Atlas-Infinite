import { useEffect, useState } from 'react'
import type { Node } from './graph'
import type { Report } from './evidence'
import { requireReview, ReviewNotice } from './review'

export type Media = {
  url: string
  source: string
  caption: string
  label?: string
  poster?: string
  platform?: string
}
export type Story = {
  research?: Report
  revisions?: Report[]
  eventIds?: number[]
  changed?: string[]
  previous?: string[]
  type: string
  subtitle: string
  timelineTitle: string
  timeline: [string, string, string][]
  chapters: { title: string; body: string; picture?: number; caption: string }[]
}
type Content = {
  canEnrich?: boolean
  images: Media[]
  videos: Media[]
  ref?: { name: string; url: string }
  story?: Story
  status: 'loading' | 'ready' | 'offline' | 'failed' | 'restricted' | 'unavailable'
  clipsReady: boolean
}
type Part =
  | { kind: 'gallery'; images: Media[]; ref: Content['ref'] }
  | { kind: 'clips'; videos: Media[] }
  | { kind: 'story'; story: Story }
  | { kind: 'end'; status: Content['status']; canEnrich?: boolean }
const empty: Content = { images: [], videos: [], status: 'loading', clipsReady: false }
const cache = new Map<string, Content>()
function store(body: string, content: Content) {
  if (!cache.has(body) && cache.size >= 40) cache.delete(cache.keys().next().value!)
  cache.set(body, content)
}

export function useDossier(node: Node) {
  const p = node.page!
  const body = JSON.stringify({
    title: p.title,
    en: p.en,
    category: p.category,
    summary: p.summary,
    question: node.question,
    related: p.related.map((t) => t.title),
  })
  const [content, set] = useState<Content>(() => cache.get(body) || empty)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const saved = cache.get(body)
    if (saved) {
      set(saved)
      return
    }
    const ac = new AbortController()
    let value = empty
    set(value)
    async function load() {
      const res = await fetch('/api/dossier', {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      await requireReview(res)
      if (!res.ok || !res.body) throw Error()
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      while (!ac.signal.aborted) {
        const { done, value: chunk } = await reader.read()
        if (done) break
        const rows = (buf + chunk).split('\n')
        buf = rows.pop()!
        for (const row of rows) {
          if (ac.signal.aborted || !row) continue
          const part: Part = JSON.parse(row)
          switch (part.kind) {
            case 'gallery':
              value = { ...value, images: part.images, ref: part.ref }
              break
            case 'clips':
              value = { ...value, videos: part.videos, clipsReady: true }
              break
            case 'story':
              value = { ...value, story: part.story }
              break
            case 'end':
              value = { ...value, status: part.status, clipsReady: true, canEnrich: part.canEnrich }
              break
          }
          set(value)
        }
      }
      if (ac.signal.aborted) return
      if (value.status === 'loading') throw Error()
      if (value.status === 'ready') store(body, value)
    }
    load().catch((error) => {
      if (ac.signal.aborted) return
      if (error instanceof ReviewNotice)
        set({ ...empty, status: error.blocked ? 'restricted' : 'unavailable' })
      else set({ ...value, status: 'failed', clipsReady: true })
    })
    return () => ac.abort()
  }, [body, attempt])
  function revise(story: Story) {
    const next = { ...content, story }
    store(body, next)
    set(next)
  }
  return { ...content, revise, retry: () => retry((n) => n + 1) }
}
