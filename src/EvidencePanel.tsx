import { BookOpenCheck, ChevronDown, ArrowUpRight, FileSearch } from 'lucide-react'
import type { Report, Check } from './evidence'
import { statusLabel } from './evidence'
import type { Story } from './dossier'
import './evidence.css'

const note = {
  matched: '',
  unverified: '检索到了资料，暂未匹配到可核对的引文。',
  empty: '没有找到合适的公开资料，内容待核实。',
  unavailable: '联网检索暂不可用，内容待核实。',
  skipped: '本轮未进行公开检索，内容待核实。',
}

export function CheckLink({ row, jump }: { row?: Check; jump: (id: string) => void }) {
  if (!row) return null
  return (
    <button className="check-link" data-result={row.status} onClick={() => jump('proof-' + row.key)}>
      <FileSearch size={14} />
      {statusLabel[row.status]}
      <ArrowUpRight size={13} />
    </button>
  )
}
function ReportGroup({ report, label }: { report: Report; label: string }) {
  const { at, sources, checks } = report
  return (
    <div className="proof-group">
      <header>
        <strong>{label}</strong>
        {at && (
          <time dateTime={new Date(at).toISOString()}>
            {new Date(at).toLocaleString('zh-CN', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}{' '}
            检索
          </time>
        )}
      </header>
      {note[report.state] && <div className="proof-note">{note[report.state]}</div>}
      {sources.length > 0 &&
        checks.map((row) => {
          const title = (
            <>
              <span data-result={row.status}>{statusLabel[row.status]}</span>
              <span>{row.claim}</span>
            </>
          )
          const anchor = 'proof-' + row.key
          return row.links.length ? (
            <details key={anchor} data-anchor={anchor} open={row.status === 'conflict' || undefined}>
              <summary>
                {title}
                <ChevronDown size={15} />
              </summary>
              {row.links.map(({ id, quote, against }) => {
                const src = sources[id - 1]
                return (
                  src && (
                    <a key={id} href={src.url} target="_blank" rel="noopener noreferrer" className="excerpt">
                      <div>
                        {against ? '不同表述' : src.excerpt ? '检索摘要' : '原文摘录'} · {src.site}
                        {src.date && ' · ' + src.date}
                        <ArrowUpRight size={14} />
                      </div>
                      <q>{quote}</q>
                    </a>
                  )
                )
              })}
            </details>
          ) : (
            <div className="unchecked" key={anchor} data-anchor={anchor}>
              {title}
            </div>
          )
        })}
      {sources.length > 0 && (
        <details className="bibliography">
          <summary>
            检索资料 · {sources.length}
            <ChevronDown size={15} />
          </summary>
          {sources.map((src) => (
            <a key={src.url} href={src.url} target="_blank" rel="noopener noreferrer">
              <span>
                {src.title}
                <small>
                  {src.site}
                  {src.date && ' · ' + src.date}
                </small>
              </span>
              <ArrowUpRight size={15} />
            </a>
          ))}
        </details>
      )}
    </div>
  )
}

export function Evidence({ page, story }: { page?: Report; story?: Story }) {
  if (!page && !story?.research && !story?.revisions?.length) return null
  return (
    <section className="evidence" data-part="evidence">
      <div className="section-label" data-anchor="proof-title">
        <BookOpenCheck />
        事实核验
      </div>
      <div className="proof-note">AI 抽查部分说法。点开可对照引文和出处，多个网站可能转载同一材料。</div>
      {page && <ReportGroup label="知识卡片" report={page} />}
      {story?.research && <ReportGroup label="专题与时间线" report={story.research} />}
      {story?.revisions?.map((report, i) => <ReportGroup label="增补内容" key={i} report={report} />)}
    </section>
  )
}
