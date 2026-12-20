import { Component, createRef, type ReactNode } from 'react'

function locate(root: HTMLElement) {
  const bounds = root.getBoundingClientRect()
  const top = bounds.top + (root.querySelector('.drawer-title')?.clientHeight || 0)
  // At the end of the document the links can never reach the normal reading line.
  const links = root.querySelector<HTMLElement>('[data-anchor="links"]')
  if (root.scrollTop > 1 && root.scrollHeight - root.scrollTop - root.clientHeight < 2 && links) {
    const y = links.getBoundingClientRect().top - bounds.top
    return { id: 'links', index: -1, offset: y, line: y }
  }
  const line = top + Math.min(150, (bounds.bottom - top) * 0.28)
  let best: HTMLElement | undefined,
    distance = Infinity
  for (const el of root.querySelectorAll<HTMLElement>('[data-anchor]')) {
    const rect = el.getBoundingClientRect()
    if (rect.bottom <= top || rect.top >= bounds.bottom) continue
    const d = Math.max(rect.top - line, line - rect.bottom, 0)
    if (d < distance) {
      best = el
      distance = d
    }
  }
  if (!best) return
  const paragraphs = Array.from(best.querySelectorAll('p'))
  const index = paragraphs.findIndex((p) => {
    const rect = p.getBoundingClientRect()
    return rect.top <= line && rect.bottom > line
  })
  const target = paragraphs[index] || best
  const rect = target.getBoundingClientRect()
  return {
    id: best.dataset.anchor!,
    index,
    offset: rect.top - bounds.top,
    line: Math.min(line, rect.bottom - 1) - bounds.top,
  }
}

export function readingContext(root: HTMLElement) {
  const at = locate(root)
  if (!at) return ''
  const block = root.querySelector<HTMLElement>('[data-anchor="' + at.id + '"]')
  if (!block) return ''
  const heading = block.querySelector('h3,h2,b,.section-label')?.textContent || ''
  const excerpt = block.querySelectorAll('p')[at.index]?.textContent || ''
  return [heading, excerpt].filter(Boolean).join(' · ').slice(0, 130)
}

// Read the actual viewport immediately before React mutates it, not when the network request began.
export class ReadingBody extends Component<{ children: ReactNode }> {
  private body = createRef<HTMLDivElement>()
  getSnapshotBeforeUpdate() {
    const root = this.body.current?.parentElement
    return root && root.scrollTop > 1 ? (locate(root) ?? null) : null
  }
  componentDidUpdate(_props: unknown, _state: unknown, at: ReturnType<typeof locate> | null) {
    const root = this.body.current?.parentElement
    if (!root || !at) return
    const block = root.querySelector<HTMLElement>('[data-anchor="' + at.id + '"]')
    if (!block) return
    const paragraphs = block.querySelectorAll('p')
    const target = paragraphs[Math.min(at.index, paragraphs.length - 1)] || block
    const r = target.getBoundingClientRect()
    // Keep a shorter replacement in view even when the old paragraph spanned multiple screens.
    const offset = Math.max(at.offset, at.line - r.height + 1)
    const delta = r.top - root.getBoundingClientRect().top - offset
    if (Math.abs(delta) > 0.5) root.scrollTop += delta
  }
  render() {
    return (
      <div className="reading" ref={this.body}>
        {this.props.children}
      </div>
    )
  }
}
