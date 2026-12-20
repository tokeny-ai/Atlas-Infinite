import type { Story } from './dossier'
import type { Report } from './evidence'

export type Update = {
  research?: Report
  chapter?: { target: number; title: string; body: string; picture?: number; caption?: string }
  event?: { target: number; after?: number; row: [string, string, string] }
}

export function applyUpdate(story: Story, update: Update, request: string): Story {
  const chapters = [...story.chapters]
  const timeline = [...story.timeline]
  const eventIds = story.eventIds?.slice() || timeline.map((_, i) => i)
  const changed: string[] = []
  const titles: string[] = []
  const keys: Record<string, string> = {}
  if (update.chapter) {
    const { target, ...chapter } = update.chapter
    const i = target ? target - 1 : chapters.length
    if (i < 0 || i > chapters.length) throw Error('Invalid chapter')
    chapters[i] = { ...chapters[i], ...chapter, caption: chapter.caption ?? chapters[i]?.caption ?? '' }
    changed.push('chapter-' + i)
    keys.chapter = 'c' + i
    titles.push(chapter.title)
  }
  if (update.event) {
    const { target, after, row } = update.event
    const i = target ? target - 1 : after
    if (i === undefined || i < 0 || i > timeline.length) throw Error('Invalid event')
    if (target) timeline[i] = row
    else {
      eventIds.splice(i, 0, eventIds.length)
      timeline.splice(i, 0, row)
    }
    changed.push('event-' + eventIds[i])
    keys.event = 't' + eventIds[i]
    titles.push(row[1])
  }
  // Invalidate only the replaced passages. Timeline IDs stay stable across insertions.
  const keep = (report: Report) => ({
    ...report,
    checks: report.checks.filter((row) => !Object.values(keys).includes(row.key)),
  })
  const revisions = (story.revisions || []).map(keep).filter((r) => r.checks.length)
  if (update.research)
    revisions.push({
      ...update.research,
      checks: update.research.checks.filter((c) => keys[c.key]).map((c) => ({ ...c, key: keys[c.key] })),
    })
  return {
    ...story,
    research: story.research && keep(story.research),
    revisions,
    chapters,
    timeline,
    eventIds,
    changed,
    previous: [...(story.previous || []), (request || '继续补充') + ' → ' + titles.join('、')].slice(-4),
  }
}
