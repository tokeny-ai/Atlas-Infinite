import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Compass,
  ExternalLink,
  Film,
  Images,
  Play,
  RefreshCw,
  X,
} from 'lucide-react'
import { Photo, ReadButton, RichText } from './Cards'
import type { Node, Topic } from './graph'
import { useDossier, type Media } from './dossier'
import { ReadingBody } from './ReadingBody'
import { EnrichBar } from './EnrichBar'
import './reader.css'

type Props = {
  node: Node
  close: () => void
  talk: () => void
  reading: boolean
  open: (topic: Topic) => void
  quiet: () => void
}
function Link({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <a href={url} rel="noopener noreferrer" target="_blank">
      {children}
      <ExternalLink size={13} />
    </a>
  )
}

function FilmPlayer({ videos, quiet, reading }: { videos: Media[]; quiet: () => void; reading: boolean }) {
  const [selected, choose] = useState<Media>()
  const [failed, fail] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (reading) video.current?.pause()
  }, [reading])
  const clip = selected || videos[0]
  const label = clip.label || clip.caption
  return (
    <div className="footage">
      <div className="player">
        {selected && failed !== clip.url ? (
          <video
            ref={video}
            key={clip.url}
            controls
            playsInline
            autoPlay
            onPlay={quiet}
            src={clip.url}
            onError={() => fail(clip.url)}
            aria-label={label}
          />
        ) : failed === clip.url ? (
          <div className="play-error">
            当前浏览器无法加载这段影像<Link url={clip.source}>前往来源观看</Link>
          </div>
        ) : (
          <button
            className="play-clip"
            aria-label={'播放影像' + label}
            onClick={() => {
              quiet()
              choose(clip)
            }}
          >
            {clip.poster && (
              <img
                referrerPolicy="no-referrer"
                src={clip.poster}
                alt=""
                onError={(e) => (e.currentTarget.hidden = true)}
              />
            )}
            <span>
              <Play fill="currentColor" size={24} />
            </span>
          </button>
        )}
      </div>
      <div className="playlist">
        {videos.map((v, i) => (
          <button
            key={v.url}
            aria-pressed={clip.url === v.url}
            onClick={() => {
              quiet()
              fail('')
              choose(v)
            }}
          >
            <span>{String(i + 1).padStart(2, '0')}</span>
            <b>{v.label || v.caption}</b>
            <Play size={13} />
          </button>
        ))}
        <Link url={clip.source}>
          {clip.source.includes('archive.org/') ? 'Internet Archive' : 'Wikimedia Commons'}
        </Link>
      </div>
    </div>
  )
}

export function Reader({ node, close, talk, reading, open, quiet }: Props) {
  const p = node.page!
  const { images, videos, ref, story, status, retry, clipsReady, canEnrich, revise } = useDossier(node)
  const [credit, source] = useState('')
  const [selected, select] = useState('')
  const [photo, view] = useState('')
  const [missing, hide] = useState<string[]>([])
  const container = useRef<HTMLElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const gallery = images.filter((m) => !missing.includes(m.url))
  const slide = gallery.find((m) => m.url === photo) || gallery[0]
  const index = gallery.indexOf(slide)
  function move(delta: number) {
    const next = (index + delta + gallery.length) % gallery.length
    view(gallery[next].url)
    rail.current?.children[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function jump(id: string) {
    container.current?.querySelector('[data-part="' + id + '"], [data-anchor="' + id + '"]')?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
  useEffect(() => {
    const changed = () => {
      const sel = window.getSelection()
      const text = sel?.toString().trim() || ''
      const within = sel?.anchorNode?.parentElement?.closest('.reading')
      select(within && text.length > 0 && text.length < 65 ? text : '')
    }
    document.addEventListener('selectionchange', changed)
    return () => document.removeEventListener('selectionchange', changed)
  }, [])
  if (status === 'restricted' || status === 'unavailable')
    return (
      <div className="veil" onClick={close}>
        <section
          role="dialog"
          aria-label="阅读详解"
          className="reader dossier"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="drawer-title">
            <span>
              <BookOpen size={17} />
              阅读详解
            </span>
            <button aria-label="关闭" onClick={close}>
              <X />
            </button>
          </div>
          <div role="status" className="unavailable">
            {status === 'restricted' ? (
              '无法查看'
            ) : (
              <>
                审核暂不可用，请稍后重试<button onClick={retry}>重试</button>
              </>
            )}
          </div>
        </section>
      </div>
    )
  const timeline = story?.timeline || []
  const chapters = story?.chapters || []
  const topics = p.related
  const search = 'https://search.bilibili.com/all?keyword=' + encodeURIComponent(p.title + ' 纪录片')
  const caption = (item: Media) =>
    chapters.find((c) => c.picture !== undefined && images[c.picture] === item)?.caption || item.caption
  const parts = [
    ['summary', '概览'],
    ['film', '影像'],
    ...(timeline.length ? [['events', '时间线']] : []),
    ['story', '深读'],
    ['links', '线索'],
  ]
  return (
    <div className="veil" onClick={close}>
      <section
        role="dialog"
        aria-label="阅读详解"
        ref={container}
        className="reader dossier"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-title">
          <span>
            <BookOpen size={17} />
            <strong>{p.title}</strong>
          </span>
          <nav aria-label="专题目录">
            {parts.map(([id, title]) => (
              <button key={id} onClick={() => jump(id)}>
                {title}
              </button>
            ))}
          </nav>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
          {status === 'loading' && <i className="research-line" />}
        </div>
        <ReadingBody>
          <section className="profile" data-part="summary">
            <div className="album" data-anchor="album">
              <div className="portrait">
                {slide ? (
                  <img
                    key={slide.url}
                    alt={slide.caption}
                    src={slide.url}
                    referrerPolicy="no-referrer"
                    onError={() => hide((old) => [...old, slide.url])}
                  />
                ) : (
                  <Photo item={node} credit={source} />
                )}
                {gallery.length > 1 && (
                  <>
                    <button aria-label="上一张照片" onClick={() => move(-1)}>
                      <ChevronLeft />
                    </button>
                    <button aria-label="下一张照片" onClick={() => move(1)}>
                      <ChevronRight />
                    </button>
                    <span>
                      <Images size={13} />
                      {index + 1} / {gallery.length}
                    </span>
                  </>
                )}
              </div>
              {gallery.length > 1 && (
                <div className="thumbnails" ref={rail}>
                  {gallery.map((item, i) => (
                    <button
                      key={item.url}
                      aria-label={'查看照片' + (i + 1)}
                      aria-pressed={item === slide}
                      onClick={() => view(item.url)}
                    >
                      <img
                        alt=""
                        src={item.url}
                        referrerPolicy="no-referrer"
                        onError={() => hide((old) => [...old, item.url])}
                      />
                    </button>
                  ))}
                </div>
              )}
              {slide && (
                <div className="photo-credit">
                  <Link url={slide.source}>{caption(slide)}</Link>
                </div>
              )}
            </div>
            <div className="overview-text" data-anchor="overview">
              <div className="eyebrow">{p.category || story?.type || '知识专题'}</div>
              <div className="title">
                <h2>{p.title}</h2>
                <ReadButton reading={reading} toggle={talk} />
              </div>
              {p.en && <small>{p.en}</small>}
              {node.question && node.question !== node.title && <blockquote>{node.question}</blockquote>}
              <RichText text={p.summary} topics={topics} open={open} />
              <div className="factslist">
                {p.facts.map(([a, b], i) => (
                  <div key={i}>
                    {a}
                    <strong>{b}</strong>
                  </div>
                ))}
              </div>
            </div>
          </section>
          <section data-part="film" className="film" data-anchor="film">
            <div className="section-label">
              <Film />
              相关影像
            </div>
            {videos.length ? (
              <FilmPlayer videos={videos} reading={reading} quiet={quiet} />
            ) : !clipsReady ? (
              <div role="status" className="finding">
                正在检索公开影像…
              </div>
            ) : (
              <div className="no-film">
                <span>暂未找到可直接播放的影像</span>
                <Link url={search}>在哔哩哔哩搜索</Link>
              </div>
            )}
          </section>
          {timeline.length > 0 && (
            <section data-part="events">
              <div className="section-label">
                <Clock3 />
                {story?.timelineTitle}
              </div>
              <ol className="chronology">
                {timeline.map(([date, title, detail], i) => {
                  const id = 'event-' + (story?.eventIds?.[i] ?? i)
                  return (
                    <li key={id} data-anchor={id} data-updated={story?.changed?.includes(id) || undefined}>
                      <time>{date}</time>
                      <div>
                        <b>{title}</b>
                        <RichText text={detail} topics={topics} open={open} />
                      </div>
                    </li>
                  )
                })}
              </ol>
            </section>
          )}
          <section data-part="story">
            <div className="section-label">
              <BookOpen />
              深度阅读
            </div>
            {story?.subtitle && (
              <div className="standfirst" data-anchor="subtitle">
                {story.subtitle}
              </div>
            )}
            {chapters.length
              ? chapters.map(({ title, body, picture, caption }, i) => {
                  const item = picture === undefined ? undefined : images[picture]
                  return (
                    <article
                      className="chapter"
                      key={i}
                      data-anchor={'chapter-' + i}
                      data-updated={story?.changed?.includes('chapter-' + i) || undefined}
                    >
                      <h3>
                        <span>{String(i + 1).padStart(2, '0')}</span>
                        {title}
                      </h3>
                      {item && !missing.includes(item.url) && (
                        <figure>
                          <a href={item.source} target="_blank" rel="noopener noreferrer">
                            <img
                              loading="lazy"
                              src={item.url}
                              alt={caption || item.caption}
                              referrerPolicy="no-referrer"
                              onError={() => hide((old) => [...old, item.url])}
                            />
                          </a>
                          <figcaption>
                            <Link url={item.source}>{caption || item.caption}</Link>
                          </figcaption>
                        </figure>
                      )}
                      {body.split(/\n+/).map((text, j) => (
                        <RichText key={j} text={text} topics={topics} open={open} />
                      ))}
                    </article>
                  )
                })
              : p.sections.map(([name, txt], i) => (
                  <article key={i} data-anchor={'chapter-' + i}>
                    <h3>{name}</h3>
                    <RichText text={txt} topics={topics} open={open} />
                  </article>
                ))}
            {status === 'loading' && (
              <div className="finding" role="status">
                正在整理专题资料…
              </div>
            )}
            {status === 'failed' && (
              <div role="status" className="no-film">
                专题未完整加载
                <button onClick={retry}>
                  <RefreshCw size={14} />
                  重新加载
                </button>
              </div>
            )}
            {status === 'offline' && <small>当前为基础阅读，配置模型后可扩展专题。</small>}
          </section>
          <section data-part="links" data-anchor="links">
            <div className="section-label">
              <Compass />
              继续探索
            </div>
            <div className="tags">
              {topics.map((t) => (
                <button key={t.title} onClick={() => open(t)}>
                  {t.title}
                  <ArrowUpRight size={13} />
                </button>
              ))}
            </div>
            {!!p.questions?.length && (
              <div className="next-asks">
                {p.questions.map((q) => (
                  <button key={q.ask} onClick={() => open({ title: q.ask })}>
                    <span>{q.angle}</span>
                    {q.ask}
                    <ArrowUpRight size={15} />
                  </button>
                ))}
              </div>
            )}
            <div className="citations">
              {p.source && <Link url={p.source.url}>资料来源 · {p.source.name}</Link>}
              {ref && ref.url !== p.source?.url && <Link url={ref.url}>延伸阅读 · {ref.name}</Link>}
              {!slide && credit && credit !== ref?.url && <Link url={credit}>配图出处</Link>}
              {node.photo?.startsWith('/space/') && <Link url="/space/CREDITS.md">图片署名</Link>}
            </div>
            <small>专题由 AI 整理，重要信息请核对原文。点击图注可访问图片来源。</small>
          </section>
        </ReadingBody>
        {story && status === 'ready' && canEnrich && (
          <EnrichBar
            page={p}
            reader={container}
            story={story}
            images={images}
            revise={revise}
            reveal={jump}
          />
        )}
        {selected && (
          <button
            className="selected-text"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => open({ title: selected })}
          >
            <Compass size={16} />
            探索「{selected.slice(0, 12)}
            {selected.length > 12 ? '…' : ''}」<ArrowUpRight size={15} />
          </button>
        )}
      </section>
    </div>
  )
}
