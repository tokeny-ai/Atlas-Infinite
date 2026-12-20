import { useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp, ArrowUpRight, Sparkles, Square } from 'lucide-react'
import { requireReview, ReviewNotice } from './review'
import type { Media, Story } from './dossier'
import type { Page } from './graph'
import { applyUpdate, type Update } from './enrichment'
import { readingContext } from './ReadingBody'

type Props = {
  page: Page
  story: Story
  images: Media[]
  reader: RefObject<HTMLElement | null>
  revise: (next: Story) => void
  reveal: (id: string) => void
}
const tried = new WeakSet<Story>()
export function EnrichBar({ page, story, images, reader, revise, reveal }: Props) {
  const [text, edit] = useState('')
  const [working, busy] = useState(false)
  const [notice, tell] = useState('')
  const [position, point] = useState(0)
  const job = useRef<AbortController | null>(null)
  const typing = useRef<HTMLInputElement>(null)
  function stop() {
    job.current?.abort()
    job.current = null
    busy(false)
  }
  async function submit(request: string) {
    if (!reader.current) return
    job.current?.abort()
    const ac = new AbortController()
    job.current = ac
    tried.add(story)
    busy(true)
    tell('')
    edit('')
    const reading = readingContext(reader.current)
    try {
      const res = await fetch('/api/dossier/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          title: page.title,
          en: page.en,
          summary: page.summary,
          request,
          reading,
          previous: story.previous,
          timeline: story.timeline,
          chapters: story.chapters.map((c) => ({
            title: c.title,
            body: c.body,
            image: c.picture === undefined ? 0 : c.picture + 1,
          })),
          photos: images.map((m) => (m.caption.startsWith('网络配图') ? '' : m.caption)),
        }),
      })
      await requireReview(res)
      if (!res.ok) throw Error()
      const change: Update = await res.json()
      if (ac.signal.aborted) return
      if (!change.chapter && !change.event) {
        tell('暂无新内容')
        return
      }
      const next = applyUpdate(story, change, request)
      point(0)
      revise(next)
    } catch (error) {
      if (ac.signal.aborted) return
      tell(error instanceof ReviewNotice ? error.message : '补充未完成，可重试')
      if (!(error instanceof ReviewNotice && error.blocked)) edit((old) => old || request)
    } finally {
      if (job.current === ac) {
        job.current = null
        busy(false)
      }
    }
  }
  useEffect(() => {
    if (story.previous?.length || tried.has(story)) return
    const timer = window.setTimeout(() => {
      if (
        !tried.has(story) &&
        !document.hidden &&
        !typing.current?.value &&
        document.activeElement !== typing.current
      )
        void submit('')
    }, 1800)
    return () => clearTimeout(timer)
  }, [story])
  useEffect(() => () => job.current?.abort(), [])
  const changed = story.changed || []
  return (
    <form
      className="enrich"
      aria-label="补充专题"
      onSubmit={(e) => {
        e.preventDefault()
        if (working && !text.trim()) return stop()
        void submit(text.trim())
      }}
    >
      <Sparkles className={working ? 'shimmer' : ''} size={17} />
      <input
        ref={typing}
        aria-label="补充方向"
        value={text}
        onChange={(e) => {
          edit(e.target.value)
          tell('')
        }}
        maxLength={240}
        placeholder={working ? '正在补充专题…' : '想补充什么？'}
      />
      <div className="revision-notice" role="status">
        {working ? (
          <span className="working">补充中</span>
        ) : (
          notice ||
          (!text && changed.length > 0 && (
            <button
              type="button"
              onClick={() => {
                reveal(changed[position])
                point((position + 1) % changed.length)
              }}
            >
              查看更新{changed.length > 1 ? ' ' + (position + 1) + '/' + changed.length : ''}
              <ArrowUpRight size={13} />
            </button>
          ))
        )}
      </div>
      <button
        className="revise"
        type="submit"
        aria-label={working && !text.trim() ? '停止补充' : text.trim() ? '提交补充方向' : '继续补充'}
      >
        {working && !text.trim() ? (
          <Square size={12} fill="currentColor" />
        ) : text.trim() ? (
          <ArrowUp size={17} />
        ) : (
          '继续补充'
        )}
      </button>
    </form>
  )
}
