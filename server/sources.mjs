// Only fixed providers are fetched. Links in their results are never requested by this server.
import { isIP } from 'node:net'

export const searchable = (s) =>
  typeof s === 'string' &&
  !!s.trim() &&
  !/(?:sk-|密码|密钥|住址|地址|电话|邮箱|身份证|个人信息|账号|[\d]{7}|@|https?:|www\.|[^\s]+:\/\/)/i.test(s)
const cnHosts =
  /(^|\.)(cn|中国|baidu\.com|so\.com|sogou\.com|baike\.com|cctv\.com|xinhuanet\.com|thepaper\.cn|people\.com\.cn|chinanews\.com|bilibili\.com|qq\.com|163\.com|sohu\.com|ifeng\.com|caixin\.com|yicai\.com|sciencenet\.cn|kepuchina\.cn|gmw\.cn|chinadaily\.com\.cn|zhihu\.com|toutiao\.com|douban\.com|ctrip\.com|huawei\.com|deepseek\.com|aliyun\.com|36kr\.com)$/i
const primary =
  /(^|\.)(gov\.cn|edu\.cn|ac\.cn|cas\.cn|xinhuanet\.com|news\.cn|people\.com\.cn|cctv\.com|kepuchina\.cn|chinanews\.com\.cn|chinanews\.com)$/i
const encyclopedias = /^(baike\.baidu\.com|baike\.so\.com|baike\.sogou\.com)$/
const clean = (s, n) =>
  typeof s === 'string'
    ? s
        .replace(/<[^>]{0,300}>/g, '')
        .replace(/\[([^\]]{1,180})\]\(https?:\/\/[^\s)]*\)/g, '$1')
        .replace(/https?:\/\/\S+|[\u0000-\u001f\s]+/g, ' ')
        .replace(/[*#|]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, n)
    : ''
export function sourceURL(raw, hybrid = false) {
  if (typeof raw !== 'string' || raw.length > 750 || !/^https?:\/\//i.test(raw)) return
  try {
    const u = new URL(raw)
    const h = u.hostname
    if (
      u.port ||
      u.username ||
      u.password ||
      !/^[a-z\d.-]+\.[a-z]{2,}$/i.test(h) ||
      isIP(h) ||
      /(?:^|\.)(?:internal|local|localhost|lan|home|test|invalid|example|onion)$/.test(h) ||
      (!hybrid && !cnHosts.test(h))
    )
      return
    u.hash = ''
    for (const k of [...u.searchParams.keys()]) {
      if (/^(?:utm_.*|spm.*|ivk_sa|bsource|from|source|wfr|seid|lemmaFrom)$/i.test(k))
        u.searchParams.delete(k)
      if (/^(?:token|access_token|password|api_?key|signature|redirect|target|url)$/i.test(k)) return
    }
    return u
  } catch {
    return
  }
}

// Group mirrors, subdomains, and repeated searches for the same publication together.
export function publisher(host) {
  const parts = host.split('.')
  return parts.slice(/\.(?:com|org|net|edu|gov|ac)\.cn$|\.co\.uk$/.test(host) ? -3 : -2).join('.')
}

async function read(response, max = 3_000_000) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    throw Error('Source unavailable')
  }
  const chunks = []
  let n = 0
  for await (const chunk of response.body) {
    if ((n += chunk.length) > max) throw Error('Source too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function searchKey(config) {
  if (config.DEEPSEEK_SEARCH_KEY) return config.DEEPSEEK_SEARCH_KEY
  const base = config.MODEL_BASE_URL || 'https://api.deepseek.com'
  if (new URL(base).origin === 'https://api.deepseek.com') return config.MODEL_API_KEY
}
async function web(provider, key, query, signal, videos = false) {
  const ds = provider === 'deepseek'
  const url = ds
    ? 'https://api.deepseek.com/v1/tools/search'
    : 'https://qianfan.baidubce.com/v2/ai_search/web_search'
  const params = ds
    ? { query, count: videos ? 5 : 10, need_content: !videos }
    : { messages: [{ role: 'user', content: query }] }
  const r = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(params),
  })
  const data = JSON.parse(await read(r))
  const rows = ds ? data.results : data.references
  if (!Array.isArray(rows)) throw Error('Search unavailable')
  const hits = rows.slice(0, 12).filter((x) => x && (videos || !x.type || x.type === 'web'))
  // Qianfan's content field can be the same excerpt as snippet, not the full page.
  return ds ? hits : hits.map((x) => ({ ...x, snippet: x.snippet || x.content, content: '' }))
}

// Accept only a direct, exact-name entry. A captcha or redirect to any other host is a miss.
export async function encyclopedia(title, signal) {
  if (!searchable(title) || !/^[\p{L}\d· -]{2,24}$/u.test(title)) return null
  const origin = 'https://baike.so.com'
  const options = {
    redirect: 'manual',
    signal,
    headers: { 'User-Agent': 'Atlas-Infinite/0.1 (https://github.com/tokeny-ai/Atlas-Infinite)' },
  }
  const response = await fetch(origin + '/doc/search?word=' + encodeURIComponent(title), options)
  const next = new URL(response.headers.get('location') || '/', origin)
  await response.body?.cancel()
  if (
    next.origin !== origin ||
    next.username ||
    next.password ||
    !/^\/doc\/\d+(-\d+)?\.html$/.test(next.pathname)
  )
    return null
  const url = origin + next.pathname
  const html = await read(await fetch(url, options), 900000)
  const name = html.match(/<title>\s*([^<]+?)_360百科<\/title>/i)?.[1]
  const body = html.match(/<meta\s+name=["']?description["']?\s+content="([^"]+)"/i)?.[1]
  if (name?.split(/[（(]/)[0].trim() !== title || !body?.includes(title)) return null
  return { title: name + ' · 360百科', url, snippet: body }
}

export function selectSources(items, hybrid = false, term = '') {
  const docs = []
  for (const [index, item] of items.entries()) {
    const u = sourceURL(item?.url, hybrid)
    const title = clean(item?.title, 70)
    if (!u || !title || /安全验证|异常页面|访问验证/.test(title)) continue
    const content = clean(item.content, 900)
    const snippet = clean(item.snippet, 500)
    const body = content.length >= 24 ? content : snippet
    if (body.length < 24 || /sk-[\w-]{12,}|-----BEGIN .*PRIVATE KEY-----/.test(body)) continue
    const site = publisher(u.hostname)
    const date = typeof item.date === 'string' ? item.date.match(/^\d{4}-\d\d-\d\d/)?.[0] : undefined
    const score =
      (term && title.includes(term) ? 4 : 0) +
      (term && title === term ? 6 : 0) +
      (/简介|概况|概览|介绍/.test(title) ? 3 : 0) +
      (primary.test(u.hostname) ? 20 : encyclopedias.test(u.hostname) ? 10 : 0) +
      (content.length >= 24 ? 5 : 0) -
      (index % 10)
    docs.push({ title, url: u.href, site, date, body, score, excerpt: content.length < 24 })
  }
  const chosen = []
  for (const { score, ...doc } of docs.sort((a, b) => b.score - a.score)) {
    if (
      chosen.some(
        (d) =>
          d.site === doc.site ||
          d.url === doc.url ||
          d.title === doc.title ||
          d.body.slice(0, 80) === doc.body.slice(0, 80)
      )
    )
      continue
    chosen.push(doc)
    if (chosen.length === 6) break
  }
  return chosen
}

const memory = new WeakMap()
export async function retrieve(config, query, term, signal, wiki, fresh = false) {
  signal.throwIfAborted()
  if (!searchable(query) || query.length > 100) return { docs: [], state: 'skipped' }
  if (!memory.has(config)) memory.set(config, new Map())
  const cache = memory.get(config)
  const key = JSON.stringify([query, term])
  const hit = cache.get(key)
  if (!fresh && hit && Date.now() - hit.at < 180000) return hit
  const limit = AbortSignal.any([signal, AbortSignal.timeout(4200)])
  const ds = searchKey(config)
  const jobs = []
  if (ds) {
    jobs.push(web('deepseek', ds, query, limit))
    if (term && searchable(term))
      jobs.push(
        web('deepseek', ds, term + ' site:baike.baidu.com', limit).then((rows) =>
          rows
            .filter(
              (r) =>
                sourceURL(r.url)?.hostname === 'baike.baidu.com' &&
                typeof r.title === 'string' &&
                r.title.split(/[(（\s_-]/)[0] === term
            )
            .slice(0, 1)
        )
      )
  }
  if (config.QIANFAN_SEARCH_KEY) jobs.push(web('baidu', config.QIANFAN_SEARCH_KEY, query, limit))
  if (term && searchable(term)) {
    jobs.push(
      encyclopedia(term, AbortSignal.any([limit, AbortSignal.timeout(1400)])).then((x) => (x ? [x] : []))
    )
    if (config.hybrid && wiki)
      jobs.push(wiki(term, limit).then((x) => (x?.extract ? [{ ...x, content: x.extract }] : [])))
  }
  const results = await Promise.allSettled(jobs)
  signal.throwIfAborted()
  const rows = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  const docs = selectSources(rows, config.hybrid, term)
  const result = {
    docs,
    at: Date.now(),
    state: docs.length
      ? 'available'
      : results.some((r) => r.status === 'rejected') || !jobs.length
        ? 'unavailable'
        : 'empty',
  }
  if (docs.length) {
    if (cache.size >= 80) cache.delete(cache.keys().next().value)
    cache.set(key, result)
  }
  return result
}

// Return canonical watch pages, never an embedded player or a guessed playback URL.
export function watchPage(row) {
  const u = sourceURL(row?.url)
  const caption = clean(row?.title, 90).replace(/_哔哩哔哩.*$/, '')
  if (!u || !caption) return
  if (/^(?:www\.|m\.)?bilibili\.com$/.test(u.hostname)) {
    const id = u.pathname.match(/^\/video\/(BV[a-zA-Z\d]{10}|av\d{1,16})\/?$/)?.[1]
    if (id) return { caption, source: 'https://www.bilibili.com/video/' + id + '/', platform: '哔哩哔哩' }
  }
  if (u.hostname === 'tv.cctv.com' && /^\/\d{4}\/\d\d\/\d\d\/VIDE[\w]+\.shtml$/.test(u.pathname))
    return { caption, source: 'https://tv.cctv.com' + u.pathname, platform: '央视网' }
}
export async function domesticFilms(config, title, signal) {
  const key = searchKey(config)
  const provider = key ? 'deepseek' : 'baidu'
  if ((!key && !config.QIANFAN_SEARCH_KEY) || !searchable(title)) return []
  const limit = AbortSignal.any([signal, AbortSignal.timeout(3200)])
  const rows = await Promise.all(
    ['tv.cctv.com', 'bilibili.com/video/'].map((site) =>
      web(provider, key || config.QIANFAN_SEARCH_KEY, title + ' 纪录片 科普 site:' + site, limit, true).catch(
        () => []
      )
    )
  )
  const seen = new Set()
  return rows
    .flat()
    .map(watchPage)
    .filter((item) => {
      if (!item || seen.has(item.source) || seen.has(item.caption)) return false
      seen.add(item.source)
      seen.add(item.caption)
      return true
    })
}
