import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronDown,
  Plus,
  Bookmark,
  History,
  ArrowUp,
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  Mic,
  Sparkles,
  X,
  Layers3,
  Square,
  Check,
  Network,
  AudioLines,
} from 'lucide-react'
import { Canvas, sky } from './Canvas'
import { Photo } from './Cards'
import { Reader } from './Reader'
import {
  active,
  addPage,
  blank,
  find,
  inquiries,
  key,
  visit,
  type Board,
  type Inquiry,
  type Node,
  type Page,
  type Point,
  type Topic,
} from './graph'
import { Voice } from './voice'
import { displayBoard, keepOriginals, requireReview, reviewSaved, ReviewNotice, safeName } from './review'
import './style.css'
import './panels.css'

type Sheet = 'history' | 'saved' | 'reader' | 'boards' | ''
type Space = { boards: Board[]; id: string }
type Boot = { seed: Page; voice: boolean; model: boolean; policy: string }
const STORE = 'atlas.space.v1'
function initial(seed: Page, policy: string): Space {
  try {
    const item = JSON.parse(localStorage.getItem(STORE) || 'null') as Space | null
    if (item?.boards?.some((b) => b.id === item.id)) {
      for (const b of item.boards) {
        const page = b.nodes[key(seed.title)]?.page
        if (page?.summary === seed.summary && !page.questions) page.questions = seed.questions
      }
      return item
    }
  } catch {}
  const b = addPage(blank(), seed, '土星')
  b.review = { policy, hidden: [] }
  return { boards: [b], id: b.id }
}
function Home({ open }: { open: (s: string) => void }) {
  return (
    <main className="empty">
      <div className="sigil">
        <i />
        <i />
        <i />
        <img src="/atlas.svg" alt="" />
      </div>
      <h1>今天想探索什么？</h1>
      <p>说出一个问题，或输入你想探索的事物</p>
      <div className="tags">
        {['土星', '敦煌莫高窟', '深海热泉', '量子纠缠'].map((x) => (
          <button key={x} onClick={() => open(x)}>
            {x}
            <ArrowUpRight size={14} />
          </button>
        ))}
      </div>
    </main>
  )
}
async function stream(query: string, board: Board, selected: Node | undefined, ac: AbortController) {
  const item = active(board)
  const cur = item?.page
  const r = await fetch('/api/explore', {
    signal: ac.signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      en: selected?.en,
      angle: selected?.inquiry?.angle,
      trail: board.path
        .slice(0, board.at + 1)
        .slice(-6)
        .map((id) => board.nodes[id].title),
      current: cur
        ? { title: cur.title, summary: cur.summary, related: cur.related, questions: cur.questions }
        : undefined,
    }),
  })
  await requireReview(r)
  if (!r.ok || !r.body) throw Error(r.status === 429 ? '探索得太快了，稍后再试' : '服务暂时无法连接')
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    const rows = (buf + value).split('\n')
    buf = rows.pop()!
    for (const line of rows) {
      const event = JSON.parse(line)
      if (event.kind === 'done') return event.node as Page
      if (event.kind === 'error') throw Error(event.message)
    }
  }
  throw Error('探索中断了，请重试')
}

function Atlas({ boot }: { boot: Boot }) {
  const [space, update] = useState(() => initial(boot.seed, boot.policy))
  const raw = space.boards.find((x) => x.id === space.id)!
  const needsReview = raw.review?.policy !== boot.policy
  const [reviewFailed, failReview] = useState(false)
  const [attempt, retryReview] = useState(0)
  const board = React.useMemo(() => displayBoard(raw, boot.policy), [raw, boot.policy])
  useEffect(() => {
    if (!needsReview) return
    const ac = new AbortController()
    failReview(false)
    reviewSaved(raw, boot.policy, ac.signal)
      .then((checked) => {
        if (!ac.signal.aborted)
          update((prev) => ({ ...prev, boards: prev.boards.map((b) => (b.id === checked.id ? checked : b)) }))
      })
      .catch(() => {
        if (!ac.signal.aborted) failReview(true)
      })
    return () => ac.abort()
  }, [raw, needsReview, boot.policy, attempt])
  const focus = active(board)
  const [sheet, drawer] = useState<Sheet>('')
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const [message, say] = useState('')
  const [audio, audioState] = useState({ phase: '', words: '' })
  const [revision, rev] = useState(0)
  const [pending, loading] = useState<Board | null>(null)
  const [extending, setExtending] = useState(false)
  const visible = pending ?? board
  const shown = active(visible)
  const request = useRef<AbortController | null>(null)
  const [voice] = useState(() => new Voice((phase, words = '') => audioState({ phase, words }), say))
  const reading = audio.phase === 'reading',
    listening = !!audio.phase && !reading
  const latest = useRef(board)
  latest.current = board
  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(space))
    } catch {
      say('浏览器存储空间不足，新变化仅在本页保留')
    }
  }, [space])
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => say(''), 4500)
      return () => clearTimeout(timer)
    }
  }, [message])
  useEffect(
    () => () => {
      voice.stop()
      request.current?.abort()
    },
    [voice]
  )
  function change(b: Board) {
    update((prev) => ({ ...prev, boards: prev.boards.map((x) => (x.id === b.id ? keepOriginals(b, x) : x)) }))
  }
  function stop() {
    request.current?.abort()
    request.current = null
    loading(null)
    setExtending(false)
    drawer('')
    voice.stop()
    say('')
  }
  function go(b: Board) {
    stop()
    change(b)
    rev((n) => n + 1)
  }
  function switchTo(other: Board) {
    stop()
    setDraft('')
    if (!other.path.length) other = { ...other, review: { policy: boot.policy, hidden: [] } }
    update((prev) => ({
      boards: prev.boards.some((b) => b.id === other.id) ? prev.boards : [other, ...prev.boards],
      id: other.id,
    }))
    rev((n) => n + 1)
  }
  function create() {
    if (!focus) return input.current?.focus()
    switchTo(blank())
    setTimeout(() => input.current?.focus(), 90)
  }
  function read(item = focus) {
    if (!item?.page) return
    if (reading) voice.stop()
    else void voice.play(item.page.say || item.page.summary)
  }
  function star() {
    const n = { ...focus, star: !focus.star }
    change({ ...board, nodes: { ...board.nodes, [focus.id]: n } })
  }
  function shift(k: string, p: Point) {
    const prev = board.offsets[k] || { x: 0, y: 0 }
    change({ ...board, offsets: { ...board.offsets, [k]: { x: prev.x + p.x, y: prev.y + p.y } } })
  }
  async function extend() {
    const page = focus.page
    if (!page || extending || pending) return
    const ac = new AbortController()
    request.current = ac
    setExtending(true)
    try {
      const r = await fetch('/api/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({ title: page.title, summary: page.summary, facts: page.facts }),
      })
      await requireReview(r)
      const questions: Inquiry[] = r.ok ? await r.json() : []
      if (!questions.length) throw Error()
      const b = latest.current
      if (ac.signal.aborted || b.id !== board.id || active(b)?.id !== focus.id) return
      const node = { ...active(b), page: { ...page, questions } }
      change({ ...b, nodes: { ...b.nodes, [node.id]: node } })
    } catch (error) {
      if (!ac.signal.aborted)
        say(error instanceof ReviewNotice ? error.message : '暂时没能生成追问，请稍后重试')
    } finally {
      if (request.current === ac) {
        request.current = null
        setExtending(false)
      }
    }
  }
  async function explore(topic: Topic | string, spoken = false) {
    const text = (typeof topic === 'string' ? topic : topic.title).trim()
    if (!text) return
    const current = latest.current
    stop()
    input.current?.blur()
    setDraft('')
    const known =
      typeof topic !== 'string' && 'id' in topic
        ? (topic as Node)
        : inquiries(current).find((n) => key(n.inquiry!.ask) === key(text)) || find(current, text)
    const query = known?.inquiry?.ask || text
    if (known?.restricted) return say('无法查看')
    if (known?.page) {
      go(visit(current, known.id))
      if (spoken) void voice.play(known.page.say || known.page.summary)
      return
    }
    const ac = new AbortController()
    request.current = ac
    // Only the committed board is persisted. Switching away or cancelling discards this projection.
    const preview = addPage(
      current,
      {
        title: known?.title || '正在探索',
        en: known?.en,
        hint: known?.hint,
        photo: known?.photo,
        category: known?.rel || '',
        summary: '',
        say: '',
        facts: [],
        sections: [],
        related: [],
      },
      query,
      known?.id,
      known?.inquiry
    )
    loading(preview)
    try {
      const parent = known && current.edges.find((edge) => edge.to === known.id)?.from
      const context = parent && current.nodes[parent]?.page ? visit(current, parent) : current
      const page = await stream(query, context, known, ac)
      if (ac.signal.aborted) return
      const next = addPage(latest.current, page, query, known?.id, known?.inquiry)
      change(next)
      if (spoken) void voice.play(page.say || page.summary)
    } catch (e) {
      if (!ac.signal.aborted) {
        // A second tap while loading belongs to this request, never to the previous card.
        drawer((open) => (open === 'reader' ? '' : open))
        if (!(e instanceof ReviewNotice && e.blocked)) setDraft(query)
        say(e instanceof TypeError ? '暂时无法连接服务，请重试' : (e as Error).message)
      }
    } finally {
      if (request.current === ac) {
        request.current = null
        loading(null)
      }
    }
  }
  function mic() {
    if (listening) {
      voice.finish()
      return
    }
    stop()
    input.current?.blur()
    void voice.listen(boot.voice, (q) => explore(q, true))
  }
  const jump = (at: number) => {
    if (pending && at === visible.at) return
    if (at >= 0 && at < board.path.length) go({ ...board, at })
  }
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (needsReview) return
      if (e.key === 'Escape') {
        if (sheet) drawer('')
        else {
          stop()
          input.current?.blur()
        }
      }
      if (e.target instanceof HTMLInputElement) return
      if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key === 'k')) {
        e.preventDefault()
        drawer('')
        input.current?.focus()
      }
      if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        jump(visible.at + (e.key === 'ArrowLeft' ? -1 : 1))
      }
    }
    const hide = () => {
      if (document.hidden) voice.stop()
    }
    window.addEventListener('keydown', press)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('keydown', press)
      document.removeEventListener('visibilitychange', hide)
    }
  })
  if (needsReview)
    return (
      <div className="app review-screen">
        <div className="atmosphere">{sky}</div>
        <span role="status">{reviewFailed ? '审核暂不可用，请稍后重试' : '正在检查已保存的画布…'}</span>
        {reviewFailed && <button onClick={() => retryReview((n) => n + 1)}>重试</button>}
        <button onClick={() => switchTo(blank())}>新建画布</button>
      </div>
    )
  const path = visible.path.slice(0, visible.at + 1)
  const rows =
    sheet === 'saved'
      ? Object.values(board.nodes).filter((n) => n.star)
      : (board.recent || [...new Set(board.path.slice().reverse())]).map((id) => board.nodes[id])
  const signal =
    audio.phase === 'connecting'
      ? '正在连接麦克风…'
      : audio.phase === 'recognizing'
        ? '正在识别…'
        : '我在听，试着问点什么'
  return (
    <div className="app">
      <div className="atmosphere">{sky}</div>
      {shown ? (
        <Canvas
          board={visible}
          extend={
            boot.model || (!shown.page?.questions && shown.photo?.startsWith('/space/')) ? extend : undefined
          }
          extending={extending}
          draft={pending ? (sheet === 'reader' ? 'opening' : 'loading') : undefined}
          version={revision}
          open={(n) => explore(n)}
          save={(k, p) => {
            if (!pending) shift(k, p)
          }}
          show={() => drawer('reader')}
          talk={() => read()}
          reading={reading}
          star={star}
        />
      ) : (
        <Home open={(q) => explore(q)} />
      )}
      <header className="top">
        <div className="brand">
          <img src="/atlas.svg" alt="" />
          <strong>知域</strong>
          <span>ATLAS</span>
        </div>
        <i className="divider" />
        <button className="board-name" aria-label="切换画布" onClick={() => drawer('boards')}>
          <span>{safeName(board, boot.policy)}</span>
          <ChevronDown size={15} />
        </button>
        <nav>
          <button aria-label="探索记录" onClick={() => drawer('history')}>
            <History />
            <span>探索记录</span>
          </button>
          <button aria-label="收藏夹" onClick={() => drawer('saved')}>
            <Bookmark />
            <span>收藏夹</span>
          </button>
          <button className="new" aria-label="新建画布" onClick={create}>
            <Plus />
            <span>新建画布</span>
          </button>
        </nav>
      </header>
      {visible.path.length > 1 && (
        <div className="trail controls">
          <button aria-label="后退" disabled={visible.at === 0} onClick={() => jump(visible.at - 1)}>
            <ArrowLeft />
          </button>
          <button
            aria-label="前进"
            disabled={visible.at === visible.path.length - 1}
            onClick={() => jump(visible.at + 1)}
          >
            <ArrowRight />
          </button>
          <i />
          {path.slice(-3).map((id, i, arr) => (
            <React.Fragment key={id + i}>
              {i > 0 && <span>/</span>}
              <button onClick={() => jump(visible.at + i + 1 - arr.length)}>{visible.nodes[id].title}</button>
            </React.Fragment>
          ))}
        </div>
      )}
      {sheet === 'reader' && !pending && focus && !focus.restricted && (
        <Reader
          key={focus.id}
          quiet={() => voice.stop()}
          close={() => drawer('')}
          talk={() => read()}
          reading={reading}
          node={focus}
          onChecked={
            boot.model
              ? (research) => {
                  const b = latest.current
                  const item = active(b)
                  if (b.id !== board.id || item?.id !== focus.id || !item.page) return
                  change({
                    ...b,
                    nodes: { ...b.nodes, [item.id]: { ...item, page: { ...item.page, research } } },
                  })
                }
              : undefined
          }
          open={(n) => explore(n)}
        />
      )}
      {sheet && sheet !== 'reader' && (
        <div className="veil" onClick={() => drawer('')}>
          <section role="dialog" className="sidebar" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-title">
              <span>
                {sheet === 'boards' ? (
                  <>
                    <Layers3 />
                    我的画布
                  </>
                ) : sheet === 'saved' ? (
                  <>
                    <Bookmark />
                    收藏夹
                  </>
                ) : (
                  <>
                    <History />
                    探索记录
                  </>
                )}
              </span>
              <button aria-label="关闭" onClick={() => drawer('')}>
                <X />
              </button>
            </div>
            {sheet === 'boards' ? (
              <>
                {space.boards.map((b, i) => (
                  <button key={b.id} className="listitem" onClick={() => switchTo(b)}>
                    <Network />
                    <div>
                      {safeName(b, boot.policy)}
                      {b.review?.policy !== boot.policy ? ' ' + (i + 1) : ''}
                      <small>{Object.keys(b.nodes).length} 个知识点</small>
                    </div>
                    {b.id === board.id && <Check />}
                  </button>
                ))}
                <button
                  className="listitem"
                  onClick={() => {
                    drawer('')
                    create()
                  }}
                >
                  <Plus />
                  新建画布
                </button>
              </>
            ) : (
              <>
                {rows.length === 0 ? (
                  <p>
                    {sheet === 'saved'
                      ? '点击知识卡片右上角的书签，在这里收藏感兴趣的内容。'
                      : '从下方输入一个主题，开始你的探索。'}
                  </p>
                ) : (
                  rows.map((n) => (
                    <button
                      disabled={n.restricted}
                      className="listitem"
                      key={n.id}
                      onClick={() => go(visit(board, n.id))}
                    >
                      {!n.restricted && <Photo item={n} />}
                      <div>
                        {n.title}
                        <small>{n.page?.category}</small>
                      </div>
                      {n.id === focus?.id ? <Check /> : <ArrowUpRight />}
                    </button>
                  ))
                )}
              </>
            )}
          </section>
        </div>
      )}
      <div className="dock">
        {message && (
          <button className="toast" role="status" onClick={() => say('')}>
            {message}
            <X size={14} />
          </button>
        )}
        <form
          className={'ask ' + (listening ? 'live' : '')}
          onSubmit={(e) => {
            e.preventDefault()
            if (listening) voice.finish()
            else if (draft.trim()) void explore(draft)
            else if (pending) stop()
          }}
        >
          {listening ? (
            <>
              <div className="wave">
                {Array.from({ length: 70 }, (_, i) => (
                  <i
                    key={i}
                    style={{ animationDelay: -i * 0.13 + 's', height: 8 + ((i * 93) % 31) + 'px' }}
                  />
                ))}
              </div>
              <button aria-label="取消聆听" type="button" onClick={() => voice.stop()}>
                <X size={18} />
              </button>
              <span aria-live="polite">{audio.words || signal}</span>
            </>
          ) : (
            <>
              <Sparkles className="magic" size={21} strokeWidth={1.65} />
              <input
                ref={input}
                aria-label="探索问题"
                maxLength={240}
                placeholder={
                  pending
                    ? '正在探索…'
                    : focus
                      ? '关于' + focus.title + '，还想了解什么？'
                      : '输入一个主题或问题…'
                }
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              {reading && (
                <button
                  type="button"
                  aria-label="停止播放"
                  className="stop-speech"
                  onClick={() => voice.stop()}
                >
                  <AudioLines size={17} />
                  <Square size={10} fill="currentColor" />
                </button>
              )}
              {!draft && !pending && !reading && <kbd>/</kbd>}
            </>
          )}
          <button
            className="voice"
            aria-label={listening ? '结束聆听' : draft.trim() ? '发送' : pending ? '停止探索' : '语音探索'}
            title={listening ? '结束聆听' : draft.trim() ? '发送' : pending ? '停止探索' : '语音探索'}
            type="button"
            onClick={() => {
              if (listening) voice.finish()
              else if (draft.trim()) void explore(draft)
              else if (pending) stop()
              else mic()
            }}
          >
            {listening || (pending && !draft.trim()) ? (
              <Square size={17} fill="currentColor" />
            ) : draft.trim() ? (
              <ArrowUp />
            ) : (
              <Mic size={22} strokeWidth={2} />
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
const root = createRoot(document.getElementById('root')!)
fetch('/api/start')
  .then(async (r) => {
    if (!r.ok) throw Error()
    const boot = await r.json()
    if (!boot.policy) throw Error()
    return boot
  })
  .then((boot) => root.render(<Atlas boot={boot} />))
  .catch(() =>
    root.render(
      <button className="retry" onClick={() => location.reload()}>
        暂时无法打开画布，点击重试
      </button>
    )
  )
