export type Source = { title: string; url: string; site: string; date?: string; excerpt: boolean }
export type Check = {
  key: string
  claim: string
  status: 'single' | 'multiple' | 'conflict' | 'unknown' | 'snippet'
  links: { id: number; quote: string; against: boolean }[]
}
export type Report = {
  at?: number
  state: 'matched' | 'unverified' | 'unavailable' | 'empty' | 'skipped'
  sources: Source[]
  checks: Check[]
}
export const statusLabel = {
  conflict: '存在分歧',
  multiple: '多源支持',
  single: '单源支持',
  snippet: '仅有摘要',
  unknown: '待核实',
}
export const reportLabel = (report: Report) => {
  if (report.checks.some((row) => row.status === 'conflict')) return '来源有分歧'
  if (report.state === 'matched') return '检索到 ' + report.sources.length + ' 个来源'
  return '待核实'
}
