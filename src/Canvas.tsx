import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { Plus, Minus, LocateFixed, Network } from 'lucide-react'
import {
  active,
  fit,
  focusView,
  layout,
  neighbors,
  other,
  zoom,
  sizes,
  type Board,
  type Lens,
  type Point,
  type View,
  type Node,
} from './graph'
import { Cover, Tile, Links } from './Cards'

export function background() {
  // Stable star field. Redrawing the React tree never rerolls the sky.
  let seed = 720
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const dots = Array.from({ length: 530 }, (_, i) => (
    <circle
      key={i}
      cx={rnd() * 1680}
      cy={rnd() * 980}
      r={rnd() ** 4 * 1.1 + 0.32}
      fill={i % 6 ? '#c5e4f9' : '#8ffff8'}
      opacity={rnd() * 0.46 + 0.08}
    />
  ))
  return (
    <svg className="stars" preserveAspectRatio="xMidYMid slice" viewBox="0 0 1680 980" aria-hidden="true">
      {dots}
    </svg>
  )
}
export const sky = background()
function screen() {
  const h = window.innerHeight,
    w = window.innerWidth
  return { w, h, compact: w < 810, mid: { x: w / 2, y: (h + (w < 810 ? -36 : -28)) / 2 } }
}
type Props = {
  board: Board
  draft?: 'loading' | 'opening'
  open: (node: Node) => void
  save: (id: string, delta: Point) => void
  star: () => void
  show: () => void
  talk: () => void
  reading: boolean
  version: number
  extend?: () => void
  extending: boolean
}
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export function Canvas({
  board: source,
  draft,
  open,
  save,
  star,
  show,
  talk,
  reading,
  version,
  extend,
  extending,
}: Props) {
  const focus = active(source)!
  const [box, resize] = useState(screen)
  const { w, h, compact, mid } = box
  const [all, overview] = useState(false)
  const [lenses, setLenses] = useState<Record<string, Lens>>({})
  const owner = source.id + '|' + focus.id
  const lens = lenses[owner] || 'mixed'
  const { board, ring } = useMemo(
    () => (all ? { board: source, ring: undefined } : focusView(source, lens)),
    [source, lens, all]
  )
  function chooseLens(next: Lens) {
    setLenses((old) => ({ ...old, [owner]: next }))
    reset()
  }
  const [hover, highlight] = useState('')
  const [view, set] = useState<View>({ scale: 1, x: 0, y: 0 })
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null)
  const [moving, move] = useState(false)
  const origin = useRef<HTMLDivElement>(null)
  const last = useRef(view)
  function update(v: View) {
    last.current = v
    set(v)
  }
  const auto = compact
    ? Math.min((w - 36) / 414, (h - 238) / 502, 1)
    : Math.min(1, (w - 46) / 1232, (h - 180) / 534)
  const base = useMemo(() => layout(board, all, compact, ring), [board, all, compact, ring])
  const points = useMemo(() => {
    if (!drag) return base
    const pts = new Map(base)
    const p = pts.get(drag.id)!
    pts.set(drag.id, { x: p.x + drag.dx, y: p.y + drag.dy })
    return pts
  }, [base, drag])
  const related = useMemo(() => neighbors(board, focus.id), [board, focus.id])
  function reset() {
    overview(false)
    update({ scale: Math.max(auto, 0.37), x: 0, y: compact ? Math.min(0, 112 + auto * 251 - mid.y) : 0 })
  }
  function toggle() {
    if (all) return reset()
    overview(true)
    update(fit(layout(source, true), w, h))
  }
  useEffect(() => {
    const onresize = () => resize(screen())
    window.addEventListener('resize', onresize)
    return () => window.removeEventListener('resize', onresize)
  }, [])
  useLayoutEffect(() => {
    move(false)
    fingers.current.clear()
    reset()
    highlight('')
    setDrag(null)
  }, [board.id, focus.id, version, w, h])
  useEffect(() => {
    let timer: number
    function wheel(e: WheelEvent) {
      e.preventDefault()
      move(true)
      const v = last.current
      if (Math.abs(e.deltaX) > 0 && !e.ctrlKey) update({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY })
      else
        update(
          zoom(
            v,
            { x: e.clientX - mid.x, y: e.clientY - mid.y },
            v.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.009 : 0.00145))
          )
        )
      clearTimeout(timer)
      timer = window.setTimeout(() => move(false), 140)
    }
    const el = origin.current!
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      clearTimeout(timer)
    }
  }, [w, h])
  const fingers = useRef(new Map<number, Point>())
  const track = useRef({ id: '', start: { x: 0, y: 0 }, last: { x: 0, y: 0 }, moved: false })
  const silent = useRef(false)
  function down(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-action]')) return
    const p = { x: e.clientX, y: e.clientY }
    fingers.current.set(e.pointerId, p)
    const wrapper = (e.target as HTMLElement).closest<HTMLElement>('[data-node]')
    silent.current = false
    track.current = {
      id: all || draft || compact || fingers.current.size > 1 ? '' : wrapper?.dataset.node || '',
      start: p,
      last: p,
      moved: false,
    }
  }
  function motion(e: React.PointerEvent<HTMLDivElement>) {
    const held = fingers.current
    if (!held.has(e.pointerId)) return
    const p = { x: e.clientX, y: e.clientY },
      g = track.current,
      v = last.current
    if (!g.moved && held.size === 1 && dist(p, g.start) < 6) return
    e.currentTarget.setPointerCapture(e.pointerId)
    g.moved = true
    silent.current = true
    move(true)
    const before = [...held.values()]
    held.set(e.pointerId, p)
    if (held.size === 2) {
      const [a, b] = [...held.values()]
      const prev = (key: 'x' | 'y') => (before[0][key] + before[1][key]) / 2
      const next = zoom(
        v,
        { x: prev('x') - mid.x, y: prev('y') - mid.y },
        (v.scale * dist(a, b)) / Math.max(1, dist(before[0], before[1]))
      )
      update({ ...next, x: next.x + (a.x + b.x) / 2 - prev('x'), y: next.y + (a.y + b.y) / 2 - prev('y') })
    } else if (g.id) setDrag({ id: g.id, dx: (p.x - g.start.x) / v.scale, dy: (p.y - g.start.y) / v.scale })
    else update({ ...v, x: v.x + p.x - g.last.x, y: v.y + p.y - g.last.y })
    g.last = p
  }
  function up(e: React.PointerEvent<HTMLDivElement>) {
    if (!fingers.current.delete(e.pointerId)) return
    if (fingers.current.size) {
      track.current.last = [...fingers.current.values()][0]
      return
    }
    if (drag) {
      save((compact ? 'm' : 'd') + '|' + focus.id + '|' + drag.id, { x: drag.dx, y: drag.dy })
      setDrag(null)
    }
    move(false)
  }
  const zoomBy = (factor: number) => update(zoom(view, { x: 0, y: 0 }, view.scale * factor))
  function relation(id: string) {
    const edge = board.edges.find((e) => other(e, focus.id) === id)
    if (edge?.to === focus.id) return edge.from === board.path[board.at - 1] ? '上一条线索' : '已探索'
    return edge?.rel || board.nodes[id].rel || '探索起点'
  }
  return (
    <>
      <div
        className={'canvas ' + (moving ? 'moving ' : '') + (all ? 'overview' : '')}
        ref={origin}
        onPointerDown={down}
        onPointerMove={motion}
        onPointerUp={up}
        onPointerCancel={up}
        onClickCapture={(e) => {
          if (silent.current && !(e.target as HTMLElement).closest('[data-action]')) {
            e.stopPropagation()
            silent.current = false
          }
        }}
      >
        <div
          className="world"
          style={{
            left: mid.x,
            top: mid.y,
            transform: 'translate3d(' + view.x + 'px,' + view.y + 'px,0) scale(' + view.scale + ')',
          }}
        >
          {!all && !compact && (
            <div className="orbits">
              <i />
              <i />
              <i />
            </div>
          )}
          <Links
            key={JSON.stringify([focus.id, all])}
            board={board}
            points={points}
            overview={all}
            hover={hover}
            compact={compact}
          />
          {[...points].map(([id, p], idx) => {
            const center = id === focus.id && !all
            const node = board.nodes[id]
            const near = related.includes(id)
            const { w: width, h: height } = center ? sizes.center : sizes.leaf
            const dim = !all && !near && !center
            return (
              <div
                key={id}
                className={'node ' + (center ? 'center' : '') + (dim ? ' distant' : '')}
                data-node={node.restricted ? undefined : id}
                style={
                  {
                    width,
                    height,
                    transform: 'translate3d(' + (p.x - width / 2) + 'px,' + (p.y - height / 2) + 'px,0)',
                    '--delay': Math.min(idx, 7) * 55 + 'ms',
                    zIndex: drag?.id === id ? 10 : undefined,
                  } as React.CSSProperties
                }
                onMouseEnter={() => highlight(id)}
                onMouseLeave={() => highlight('')}
              >
                {center ? (
                  <Cover
                    node={node}
                    draft={draft}
                    show={show}
                    star={star}
                    talk={talk}
                    reading={reading}
                    lens={lens}
                    chooseLens={chooseLens}
                    extend={extend}
                    extending={extending}
                  />
                ) : (
                  <Tile
                    node={node}
                    rel={relation(id)}
                    focused={id === focus.id}
                    open={() => {
                      if (id === focus.id) reset()
                      else open(node)
                    }}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="zoom controls">
        <button aria-label="缩小" onClick={() => zoomBy(0.82)}>
          <Minus />
        </button>
        <button className="percent" aria-label="原始大小" onClick={() => update({ ...view, scale: 1 })}>
          {Math.round(view.scale * 100)}%
        </button>
        <button aria-label="放大" onClick={() => zoomBy(1.22)}>
          <Plus />
        </button>
        <i />
        <button aria-label="回到中心" title="回到中心" onClick={reset}>
          <LocateFixed />
        </button>
      </div>
      <button className={'map-toggle controls ' + (all ? 'selected' : '')} onClick={toggle}>
        {all ? (
          <>
            <LocateFixed size={17} />
            回到焦点
          </>
        ) : (
          <>
            <Network size={17} />
            全景图谱<span>{Object.keys(source.nodes).length}</span>
          </>
        )}
      </button>
    </>
  )
}
