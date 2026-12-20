import { memo, useEffect, useState } from 'react'
import {
  ArrowUpRight,
  AudioLines,
  Bookmark,
  BookOpen,
  Orbit,
  Pause,
  Plus,
  ChevronRight,
  Compass,
  Sparkles,
  ScanSearch,
  Check,
} from 'lucide-react'
import type { Board, Lens, Node, Point, Topic } from './graph'
import { reportLabel } from './evidence'
import { other, active, sizes, key } from './graph'

type Ref = { photo?: string; url: string; name: string; title?: string }
const cache = new Map<string, Promise<Ref | null>>()
const images = new Set<string>()
// Keep the exact visible thumbnail in place while the expanded card resolves its image.
const thumbnails = new Map<string, string>()
const alternatives = new Map<string, Promise<{ url: string; source: string }[]>>()
function preload(t: Topic) {
  if (t.photo || !t.title) return
  const k = new URLSearchParams({ title: t.title, en: t.en || '' }).toString()
  if (cache.size > 300) cache.delete(cache.keys().next().value!)
  if (!cache.has(k))
    cache.set(
      k,
      fetch('/api/reference?' + k)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    )
}
function useRefPage(t: Topic) {
  const k = new URLSearchParams({ title: t.title, en: t.en || '' }).toString()
  const [value, set] = useState<{ k: string; page: Ref | null }>()
  useEffect(() => {
    if (t.photo || !t.title) return
    let alive = true
    preload(t)
    cache.get(k)!.then((page) => {
      if (alive) set({ k, page })
    })
    return () => {
      alive = false
    }
  }, [k, t.photo, t.title])
  return value?.k === k ? value.page : undefined
}
export function Photo({ item, credit }: { item: Topic; credit?: (source: string) => void }) {
  const ref = useRefPage(item)
  const direct = item.photo || ref?.photo
  const k = new URLSearchParams({ title: item.title, en: item.en || '', hint: item.hint || '' }).toString()
  const [failed, setFailed] = useState<string[]>([])
  const [alt, setAlt] = useState<{ key: string; items: { url: string; source: string }[] }>()
  const redirect = !!(
    ref?.title &&
    item.en &&
    key(ref.title) !== key(item.en) &&
    key(ref.title) !== key(item.title)
  )
  const next = alt?.key === k && alt.items.find((i) => !failed.includes(i.url))
  const cached = thumbnails.get(k)
  const url = next
    ? next.url
    : cached && !failed.includes(cached)
      ? cached
      : direct && !failed.includes(direct)
        ? direct
        : undefined
  useEffect(() => {
    if (item.photo || ref === undefined || (direct && !redirect && !failed.includes(direct))) return
    let active = true
    if (!alternatives.has(k))
      alternatives.set(
        k,
        fetch('/api/illustrations?' + k)
          .then(async (r) => (r.ok ? r.json() : []))
          .catch(() => [])
      )
    alternatives.get(k)!.then((items) => {
      if (active) setAlt({ key: k, items })
    })
    return () => {
      active = false
    }
  }, [k, ref, direct, redirect, item.photo, failed])
  const [loaded, setLoaded] = useState('')
  useEffect(() => {
    if (credit) credit(next ? next.source : ref?.url || '')
  }, [next, credit, ref])
  const id = [...item.title].reduce((n, c) => n + c.charCodeAt(0), 0)
  return (
    <div className={'photo ' + (item.photo?.split('/').at(-1)?.split('.')[0] || 'webphoto')}>
      {(!url || (!images.has(url) && loaded !== url)) && (
        <div className="placeholder" style={{ '--hue': (id % 210) + 140 } as React.CSSProperties}>
          <Orbit size={70} strokeWidth={0.65} />
          <span>{item.en || item.title}</span>
        </div>
      )}
      {url && (
        <img
          src={url}
          className={images.has(url) || loaded === url ? 'ready' : ''}
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed((a) => [...a, url])}
          onLoad={() => {
            images.add(url)
            if (thumbnails.size >= 300) thumbnails.delete(thumbnails.keys().next().value!)
            thumbnails.set(k, url)
            setLoaded(url)
          }}
          alt={item.title}
        />
      )}
    </div>
  )
}

export function ReadButton({ reading, toggle }: { reading: boolean; toggle: () => void }) {
  return (
    <button
      data-action
      className={'speak ' + (reading ? 'on' : '')}
      onClick={toggle}
      aria-label={reading ? '停止讲解' : '语音讲解'}
    >
      {reading ? <Pause size={15} fill="currentColor" /> : <AudioLines size={17} />}{' '}
      {reading ? '停止' : '讲解'}
    </button>
  )
}
export function Cover({
  node,
  draft,
  show,
  star,
  talk,
  reading,
  lens,
  chooseLens,
  extend,
  extending,
}: {
  node: Node
  draft?: 'loading' | 'opening'
  show: () => void
  star: () => void
  talk: () => void
  reading: boolean
  lens: Lens
  chooseLens: (lens: Lens) => void
  extend?: () => void
  extending: boolean
}) {
  const page = node.page!
  if (node.restricted)
    return (
      <article className="cover unavailable" role="status">
        无法查看
      </article>
    )
  const question = node.inquiry && page.title !== node.inquiry.ask ? node.inquiry : null
  return (
    <article
      className="cover"
      aria-label={page.title + '知识卡片'}
      aria-busy={!!draft}
      onClick={(event) => {
        if (!(event.target as Element).closest('button, [data-action]')) show()
      }}
    >
      <div className="hero">
        {draft && !node.photo && !node.en ? <Photo item={{ title: '' }} /> : <Photo item={node} />}
        <span className="category">
          <i />
          {page.category || '知识条目'}
          {page.research && (
            <span
              className="source-count"
              data-alert={page.research.checks.some((c) => c.status === 'conflict') || undefined}
            >
              {reportLabel(page.research)}
            </span>
          )}
        </span>
        {question && (
          <div className="answer-context">
            <span>{question.angle}</span>
            {question.ask}
          </div>
        )}
        {!draft && (
          <button
            data-action
            className={'bookmark ' + (node.star ? 'saved' : '')}
            aria-label={node.star ? '取消收藏' : '收藏节点'}
            title={node.star ? '取消收藏' : '收藏节点'}
            onClick={star}
          >
            <Bookmark size={18} fill={node.star ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>
      <div className="intro">
        <div className="title">
          <h1 className={node.inquiry && !question ? 'question-heading' : ''} title={page.title}>
            {page.title}
          </h1>
          {page.en && page.title.length * 30 + page.en.length * 8 < 254 && <span>{page.en}</span>}
          {!draft && <ReadButton reading={reading} toggle={talk} />}
        </div>
        {page.summary ? (
          <p className={'summary' + (page.summary.length > 66 ? ' long' : '')}>{page.summary}</p>
        ) : (
          <div className="skeleton" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        )}
        <div className="metrics">
          {page.facts.map(([label, value], i) => (
            <div key={i}>
              <small>{label}</small>
              <b className={value.replace(/[^\x00-\x7f]/g, 'aa').length > 12 ? 'lengthy' : ''} title={value}>
                {value}
              </b>
            </div>
          ))}
        </div>
        {draft ? (
          <div className="detail discovering" role="status" data-action>
            <Compass className="spinner" size={16} />
            {draft === 'opening' ? (
              '正在准备详解…'
            ) : (
              <button onClick={show} aria-haspopup="dialog" aria-label="加载后打开详解">
                正在探索
              </button>
            )}
          </div>
        ) : (
          <div className="detail">
            <button data-action className="read-more" onClick={show} aria-haspopup="dialog">
              <BookOpen size={16} />
              阅读详解
              <ChevronRight size={14} />
            </button>
            {page.questions?.length ? (
              <div data-action className="lenses" role="group" aria-label="探索视角">
                {(
                  [
                    ['mixed', '精选'],
                    ['topics', '词条'],
                    ['questions', '追问'],
                  ] as const
                ).map(([value, name]) => (
                  <button key={value} aria-pressed={lens === value} onClick={() => chooseLens(value)}>
                    {name}
                  </button>
                ))}
              </div>
            ) : (
              extend && (
                <button data-action className="more-questions" disabled={extending} onClick={extend}>
                  <Sparkles size={15} className={extending ? 'spinner' : ''} />
                  {extending ? '正在生成追问' : '生成追问'}
                </button>
              )
            )}
          </div>
        )}
      </div>
    </article>
  )
}

export function RichText({
  text,
  topics,
  open,
}: {
  text: string
  topics: Topic[]
  open: (t: Topic) => void
}) {
  const candidates = topics
    .filter((t) => t.title.length > 1 && text.includes(t.title))
    .sort((a, b) => b.title.length - a.title.length)
  const pieces: React.ReactNode[] = []
  let rest = text
  while (rest && candidates.length) {
    const topic = candidates
      .filter((t) => rest.includes(t.title))
      .sort((a, b) => rest.indexOf(a.title) - rest.indexOf(b.title))[0]
    if (!topic) break
    const n = rest.indexOf(topic.title)
    pieces.push(
      rest.slice(0, n),
      <button className="inline-topic" key={topic.title} onClick={() => open(topic)}>
        {topic.title}
      </button>
    )
    rest = rest.slice(n + topic.title.length)
    candidates.splice(candidates.indexOf(topic), 1)
  }
  return (
    <p>
      {pieces}
      {rest}
    </p>
  )
}

const segmentation =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
const QuestionText = memo(function QuestionText({ ask }: { ask: string }) {
  if (!segmentation || ask.length > 19) return <strong>{ask}</strong>
  const words = Array.from(segmentation.segment(ask), ({ segment, index }) => (
    <span key={index}>{segment}</span>
  ))
  return <strong>{words}</strong>
})
export function Tile({
  node,
  rel,
  open,
  focused,
}: {
  node: Node
  rel: string
  open: () => void
  focused: boolean
}) {
  if (node.restricted)
    return (
      <button disabled className="tile unavailable">
        无法查看
      </button>
    )
  if (node.inquiry) {
    const { ask, angle } = node.inquiry
    return (
      <button
        className={'tile inquiry ' + (focused ? 'selected' : '')}
        aria-label={'追问' + ask}
        title={angle + ' · ' + ask}
        onClick={open}
      >
        <svg className="contour" viewBox="0 0 200 134" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => (
            <path
              key={i}
              d={`M${44 + i * 8} -12 Q${142 + i * 3} ${6 + i * 3} ${148 + i * 5} 56 T 224 ${99 + i * 4}`}
            />
          ))}
        </svg>
        <span className="angle">
          <ScanSearch size={15} />
          {angle}
        </span>
        <span className="tile-icon">
          {node.star ? (
            <Bookmark size={14} fill="currentColor" />
          ) : node.page ? (
            <Check size={15} />
          ) : (
            <ArrowUpRight size={16} />
          )}
        </span>
        <QuestionText ask={ask} />
      </button>
    )
  }
  return (
    <button
      className={'tile ' + (focused ? 'selected' : '')}
      title={node.title + ' · ' + rel}
      aria-label={'探索' + node.title}
      onClick={open}
    >
      <Photo item={node} />
      <span className="tile-icon">
        {node.star ? (
          <Bookmark size={14} fill="currentColor" />
        ) : node.page ? (
          <ArrowUpRight size={16} />
        ) : (
          <Plus size={16} />
        )}
      </span>
      <div className="tile-caption">
        <strong>{node.title}</strong>
        <span>{rel}</span>
      </div>
    </button>
  )
}

type LinkProps = {
  board: Board
  points: Map<string, Point>
  overview: boolean
  hover: string
  compact: boolean
}
export function Links({ board, points, overview, hover, compact }: LinkProps) {
  const id = active(board)?.id
  return (
    <svg className="threads" width="1" height="1" aria-hidden="true">
      {board.edges.map((edge, i) => {
        const near = other(edge, id)
        const a = points.get(near ? id : edge.from),
          b = points.get(near || edge.to)
        if (!a || !b) return null
        const major = !!near && !overview
        const hot = !!hover && (major || overview) && (edge.from === hover || edge.to === hover)
        const dir = b.x > a.x ? 1 : -1
        const x1 = a.x + dir * (major ? sizes.center.w / 2 : 100),
          x2 = b.x - dir * 100
        const y1 = a.y + (major ? Math.max(-142, Math.min(142, (b.y - a.y) * 0.63)) : 0),
          y2 = b.y
        const mid = (x1 + x2) / 2
        const v = Math.sign(b.y - a.y)
        let d = 'M' + x1 + ' ' + y1 + ' C' + mid + ' ' + y1 + ' ' + mid + ' ' + y2 + ' ' + x2 + ' ' + y2
        if (Math.abs(b.x - a.x) < (major ? 326 : 205)) {
          const start = a.y + (major ? 251 : 67) * v,
            end = b.y - 67 * v
          d =
            'M' +
            a.x +
            ' ' +
            start +
            ' C' +
            a.x +
            ' ' +
            (start + end) / 2 +
            ' ' +
            b.x +
            ' ' +
            (start + end) / 2 +
            ' ' +
            b.x +
            ' ' +
            end
        }
        return (
          <g
            key={edge.from + '~' + edge.to}
            className={
              (hot ? 'hot' : major ? 'direct' : overview ? 'all' : 'far') +
              (major && board.nodes[edge.to].inquiry && edge.from === id ? ' question-link' : '')
            }
          >
            <path d={d} fill="none" />
            {major && !compact && Math.abs(b.x - a.x) >= 326 && (
              <>
                <circle cx={x1} cy={y1} r="3.4" />
                <circle cx={x2} cy={y2} r="2.8" />
                <circle className="spark" r="2.4">
                  <animateMotion
                    dur={4 + (i % 4) + 's'}
                    repeatCount="indefinite"
                    begin={-i * 1.7 + 's'}
                    path={d}
                  />
                </circle>
              </>
            )}
          </g>
        )
      })}
    </svg>
  )
}
