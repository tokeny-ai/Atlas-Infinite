import type { Board, Node } from './graph'

export class ReviewNotice extends Error {
  readonly blocked: boolean
  constructor(blocked: boolean) {
    super(blocked ? '无法查看' : '审核暂不可用，请稍后重试')
    this.blocked = blocked
  }
}
export async function requireReview(response: Response) {
  if (response.status === 403) throw new ReviewNotice(true)
  if (
    response.status === 503 &&
    (
      await response
        .clone()
        .json()
        .catch(() => null)
    )?.code === 'review_unavailable'
  )
    throw new ReviewNotice(false)
}

// Recheck only the saved board being opened. Never send other boards or the user's layout.
export async function reviewSaved(b: Board, policy: string, signal: AbortSignal) {
  const hidden: string[] = []
  let items: unknown[] = [],
    ids: string[] = [],
    bytes = 0
  const flush = async () => {
    if (!items.length) return
    const response = await fetch('/api/review-saved', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    })
    if (!response.ok) throw new ReviewNotice(false)
    const result = await response.json()
    if (result.policy !== policy || !Array.isArray(result.hidden)) throw new ReviewNotice(false)
    for (const index of result.hidden) {
      if (!Number.isInteger(index) || !ids[index]) throw new ReviewNotice(false)
      hidden.push(ids[index])
    }
    items = []
    ids = []
    bytes = 0
  }
  for (const n of Object.values(b.nodes)) {
    const item = {
      title: n.title,
      en: n.en,
      hint: n.hint,
      photo: n.photo,
      rel: n.rel,
      question: n.question,
      inquiry: n.inquiry,
      page: n.page,
    }
    const size = new TextEncoder().encode(JSON.stringify(item)).length + 1
    if (items.length >= 18 || bytes + size > 22000) await flush()
    items.push(item)
    ids.push(n.id)
    bytes += size
  }
  await flush()
  return { ...b, review: { policy, hidden } }
}

export function safeName(b: Board, policy: string) {
  if (!b.path.length) return '新画布'
  if (b.review?.policy !== policy) return '待检查的画布'
  if (b.review.hidden.includes(b.path[0])) return '无法查看'
  return b.nodes[b.path[0]].title + ' · 探索'
}

// Only pass placeholders to React, graph search and model context. Keep the originals on this device.
export function displayBoard(raw: Board, policy: string): Board {
  if (raw.review?.policy !== policy || !raw.review.hidden.length) return raw
  const nodes = { ...raw.nodes }
  const names = new Set<string>(),
    asks = new Set<string>()
  for (const id of raw.review.hidden) {
    const n = nodes[id]
    if (!n) continue
    if (n.inquiry) asks.add(n.inquiry.ask)
    else {
      names.add(n.title)
      if (n.en) names.add(n.en)
    }
    const placeholder: Node = { id, title: '无法查看', restricted: true }
    if (n.page)
      placeholder.page = {
        title: placeholder.title,
        summary: '',
        say: '',
        category: '',
        facts: [],
        questions: [],
        sections: [],
        related: [],
      }
    nodes[id] = placeholder
  }
  // A reference can also be embedded in a parent's detail view and next-turn context.
  for (const n of Object.values(nodes)) {
    const p = n.page
    if (!p || n.restricted) continue
    const related = p.related.filter((t) => !names.has(t.title) && !(t.en && names.has(t.en)))
    const questions = p.questions?.filter((q) => !asks.has(q.ask))
    if (related.length !== p.related.length || questions?.length !== p.questions?.length)
      nodes[n.id] = { ...n, page: { ...p, related, questions } }
  }
  const edges = raw.edges.map((e) =>
    nodes[e.from]?.restricted || nodes[e.to]?.restricted ? { ...e, rel: '' } : e
  )
  return { ...raw, name: safeName(raw, policy), nodes, edges }
}
export function keepOriginals(b: Board, raw: Board): Board {
  if (!raw.review?.hidden.length) return b
  const nodes = { ...b.nodes }
  // Keep masked content intact when updating a visible page's questions or source report.
  for (const n of Object.values(nodes)) {
    const original = raw.nodes[n.id]?.page
    if (!original || !n.page || n.page === original || n.restricted) continue
    const page =
      original.questions?.length || !n.page.questions?.length
        ? original
        : { ...original, questions: n.page.questions }
    nodes[n.id] = {
      ...n,
      page:
        n.page.research && n.page.research !== original.research
          ? { ...page, research: n.page.research }
          : page,
    }
  }
  for (const id of raw.review.hidden) nodes[id] = raw.nodes[id]
  return { ...b, nodes, name: raw.name, edges: [...raw.edges, ...b.edges.slice(raw.edges.length)] }
}
