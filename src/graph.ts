import type { Report } from './evidence'
export type Point = { x: number; y: number }
export type Topic = { title: string; en?: string; photo?: string; rel?: string; hint?: string }
export type Inquiry = { angle: string; ask: string }
export type Lens = 'mixed' | 'topics' | 'questions'
export type Page = Topic & {
  summary: string
  say: string
  category: string
  facts: string[][]
  sections: string[][]
  related: Topic[]
  questions?: Inquiry[]
  research?: Report
  source?: { name: string; url: string }
}
export type Node = Topic & {
  id: string
  page?: Page
  star?: boolean
  question?: string
  inquiry?: Inquiry
  restricted?: boolean
}
export type Edge = { from: string; to: string; rel: string }
export type Board = {
  review?: { policy: string; hidden: string[] }
  name: string
  id: string
  nodes: Record<string, Node>
  edges: Edge[]
  path: string[]
  recent?: string[]
  at: number
  offsets: Record<string, Point>
}
export type View = Point & { scale: number }
export const key = (s: string) =>
  s
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[。？！?!]+$/u, '')
    .trim()
export function blank(): Board {
  return { name: '新画布', id: crypto.randomUUID(), path: [], at: -1, nodes: {}, edges: [], offsets: {} }
}
export const active = (b: Board) => b.nodes[b.path[b.at]]
export function find(b: Board, q: string) {
  const k = key(q)
  // An answer can have exactly the same title and English illustration term as an entity.
  return Object.values(b.nodes).find(
    (n) => !n.restricted && !n.inquiry && (n.id === k || key(n.title) === k || (n.en && key(n.en) === k))
  )
}
export function visit(b: Board, id: string): Board {
  if (!b.nodes[id]?.page || active(b)?.id === id) return b
  const path = [...b.path.slice(0, b.at + 1), id]
  const recent = [id, ...new Set((b.recent || b.path.slice().reverse()).filter((k) => k !== id))]
  return { ...b, path, recent, at: path.length - 1 }
}
export function addPage(b: Board, page: Page, query: string, selected?: string, inquiry?: Inquiry): Board {
  const current = active(b)
  let id = selected || find(b, page.title)?.id || key(page.title)
  if (!selected && b.nodes[id]?.page && key(query) !== id) id = key(query)
  const photo = page.photo || b.nodes[id]?.photo
  const center = {
    ...b.nodes[id],
    id,
    title: page.title,
    en: page.en,
    hint: page.hint,
    photo,
    page,
    question: query,
    inquiry,
  }
  const nodes = { ...b.nodes, [id]: center }
  const edges = b.edges.slice()
  const link = (from: string, to: string, rel: string) => {
    if (
      from === to ||
      edges.some((e) => (e.from === from && e.to === to) || (e.to === from && e.from === to))
    )
      return
    edges.push({ from, to, rel })
  }
  // Opening a distant suggestion from the overview must not assert a new relationship.
  if (current && (!selected || inquiry)) link(current.id, id, inquiry?.angle || '延伸探索')
  for (const t of page.related) {
    const other =
      find({ ...b, nodes }, t.title)?.id || (t.en && find({ ...b, nodes }, t.en)?.id) || key(t.title)
    if (!other || other === id) continue
    if (!Object.hasOwn(nodes, other))
      Object.defineProperty(nodes, other, {
        enumerable: true,
        writable: true,
        configurable: true,
        value: { ...t, id: other },
      })
    link(id, other, t.rel || '相关')
  }
  return visit({ ...b, nodes, edges, name: current ? b.name : page.title + ' · 探索' }, id)
}
export const other = (edge: Edge, id: string) =>
  edge.from === id ? edge.to : edge.to === id ? edge.from : ''
export const neighbors = (b: Board, id: string) =>
  b.edges.flatMap((e) => (other(e, id) ? [other(e, id)] : []))

export function inquiries(b: Board): Node[] {
  const focus = active(b)
  return (focus?.page?.questions || [])
    .map((inquiry) => {
      // Scope even identical wording to its subject. Use the same key while the tile moves into focus.
      const id = '@q:' + focus.id.length + ':' + focus.id + key(inquiry.ask)
      return b.nodes[id] || { id, title: inquiry.ask, rel: inquiry.angle, inquiry }
    })
    .filter((n) => !n.restricted)
}

// Project only the active ring. Suggestions never enter storage, history or the overview until answered.
export function focusView(b: Board, lens: Lens): { board: Board; ring?: string[] } {
  const focus = active(b)
  const questions = inquiries(b)
  if (!questions.length) return { board: b }
  const adjacent = neighbors(b, focus.id)
  const topics = [
    ...new Set([
      ...focus.page!.related.map((t) => find(b, t.title)?.id || (t.en && find(b, t.en)?.id)),
      ...adjacent,
    ]),
  ]
    .filter((id): id is string => !!id && adjacent.includes(id) && !b.nodes[id]?.inquiry)
    .slice(0, 6)
  const asks = questions.map((n) => n.id)
  const ring =
    lens === 'topics'
      ? topics
      : lens === 'questions'
        ? asks
        : Array.from({ length: Math.max(topics.length, asks.length) }, (_, i) => [topics[i], asks[i]])
            .flat()
            .filter(Boolean)
            .slice(0, 6)
  const pending = questions.filter((n) => ring.includes(n.id) && !n.page)
  if (!pending.length) return { board: b, ring }
  const nodes = { ...b.nodes }
  const edges = b.edges.slice()
  for (const n of pending) {
    nodes[n.id] = n
    edges.push({ from: focus.id, to: n.id, rel: n.inquiry!.angle })
  }
  return { board: { ...b, nodes, edges }, ring }
}
export const sizes = { center: { w: 414, h: 502 }, leaf: { w: 200, h: 134 } }
export function slot(index: number, count = 6) {
  const direction = index % 2 ? 1 : -1
  const side = Math.ceil((Math.min(6, count) - (index % 2)) / 2)
  const y = (Math.floor(index / 2) - (side - 1) / 2) * (side === 3 ? 197 : 250)
  return { x: direction * (side === 3 ? (y === 0 ? 516 : 444) : 468), y }
}
export function layout(b: Board, overview = false, compact = false, ring?: string[]) {
  const origin = active(b)?.id
  const pts = new Map<string, Point>()
  if (!origin) return pts
  const overviewWidth = 258
  const adjacent = new Map<string, string[]>()
  for (const { from, to } of b.edges) {
    if (!adjacent.has(from)) adjacent.set(from, [])
    if (!adjacent.has(to)) adjacent.set(to, [])
    adjacent.get(from)!.push(to)
    adjacent.get(to)!.push(from)
  }
  if (overview) {
    // Breadth-first columns keep shared nodes unique even when there are cycles.
    const seen = new Set([b.path[0]])
    let level = [b.path[0]],
      x = 0
    while (level.length) {
      const next: string[] = []
      const rows = Math.min(6, level.length)
      level.forEach((id, i) => {
        pts.set(id, { x: x + Math.floor(i / rows) * overviewWidth, y: ((i % rows) - (rows - 1) / 2) * 168 })
        for (const nbr of adjacent.get(id) || [])
          if (!seen.has(nbr)) {
            next.push(nbr)
            seen.add(nbr)
          }
      })
      x += Math.ceil(level.length / rows) * overviewWidth
      level = next
    }
    return pts
  }
  pts.set(origin, { x: 0, y: 0 })
  const current = active(b)
  const near = ring || adjacent.get(origin) || []
  const suggested =
    current.page?.related.map((t) => find(b, t.title)?.id || (t.en && find(b, t.en)?.id)) || []
  const previous = b.path[b.at - 1]
  const ranking = (id: string) => (id === previous ? -1 : suggested.includes(id) ? suggested.indexOf(id) : 99)
  if (!ring) near.sort((a, b) => ranking(a) - ranking(b))
  const queue: string[] = []
  near.slice(0, 6).forEach((id, i) => {
    const point = compact
      ? { x: (i % 2 ? 1 : -1) * 107, y: 340 + Math.floor(i / 2) * 148 }
      : slot(i, near.length)
    pts.set(id, point)
    queue.push(id)
  })
  const occupied = new Set<string>()
  function place(id: string, parent: string, i: number) {
    const base = pts.get(parent)!
    const dir = Math.sign(base.x) || (i % 2 ? 1 : -1)
    const x = compact
      ? dir * (Math.max(1, Math.round(Math.abs(base.x) / 230)) + 1) * 230
      : dir * (Math.max(0, Math.round((Math.abs(base.x) - 610) / 275)) * 275 + 925)
    const row = Math.round(base.y / 174)
    let y = row * 174
    for (let d = 1; occupied.has(x + ':' + y); d++) y = (row + (d % 2 ? 1 : -1) * Math.ceil(d / 2)) * 174
    pts.set(id, { x, y })
    occupied.add(x + ':' + y)
    queue.push(id)
  }
  near.slice(6).forEach((id, i) => place(id, origin, i))
  // Cycles must not reintroduce hidden siblings as distant nodes with lines across the focus.
  const excluded = ring ? new Set((adjacent.get(origin) || []).filter((id) => !ring.includes(id))) : null
  for (let i = 0; i < queue.length; i++) {
    for (const id of adjacent.get(queue[i]) || [])
      if (!pts.has(id) && !excluded?.has(id)) place(id, queue[i], i)
  }
  for (const [id, p] of pts) {
    const delta = b.offsets[(compact ? 'm' : 'd') + '|' + origin + '|' + id]
    if (delta) pts.set(id, { x: p.x + delta.x, y: p.y + delta.y })
  }
  return pts
}
export function fit(points: Map<string, Point>, width: number, height: number): View {
  const all = [...points.values()]
  if (!all.length) return { x: 0, y: 0, scale: 1 }
  const x = all.map((p) => p.x),
    y = all.map((p) => p.y)
  const l = Math.min(...x),
    r = Math.max(...x),
    t = Math.min(...y),
    b = Math.max(...y)
  const scale = Math.min(
    1.15,
    Math.max(0.04, (width - 56) / (r - l + 214)),
    Math.max(0.04, (height - 184) / (b - t + 150))
  )
  return { scale, x: (-(l + r) / 2) * scale, y: (-(b + t) / 2) * scale }
}
export function zoom(v: View, p: Point, want: number): View {
  const scale = Math.min(2.35, Math.max(0.04, want)),
    ratio = scale / v.scale
  return { scale, x: p.x - (p.x - v.x) * ratio, y: p.y - (p.y - v.y) * ratio }
}
