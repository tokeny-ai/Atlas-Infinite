import { createServer } from 'node:http'
import { existsSync, readFileSync, createReadStream, statSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { resolve, extname, sep } from 'node:path'
import { attachMic, speech } from './voice.mjs'
import { createModerator, POLICY, ReviewError } from './moderation.mjs'
import { reviewedStream, questions, thumbnail, recheck } from './reviewed-routes.mjs'
import { enrich } from './enrichment.mjs'
import { sample } from './catalog.mjs'

const readEnv = (file) => (file && existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {})
const env = { ...readEnv('.env'), ...process.env }
const model = readEnv(env.MODEL_CONFIG),
  audio = readEnv(env.SPEECH_CONFIG)
const config = {
  MODEL_ID: env.MODEL_ID || model.MODEL_ID,
  MODEL_BASE_URL: env.MODEL_BASE_URL || model.MODEL_BASE_URL,
  MODEL_API_KEY: env.MODEL_API_KEY || model.MODEL_API_KEY,
  REVIEW_MODEL_ID: env.REVIEW_MODEL_ID,
  DEEPSEEK_SEARCH_KEY: env.DEEPSEEK_SEARCH_KEY,
  QIANFAN_SEARCH_KEY: env.QIANFAN_SEARCH_KEY,
  hybrid: env.SOURCE_MODE === 'hybrid',
  voice: env.DASHSCOPE_API_KEY || audio.DASHSCOPE_API_KEY || audio.API_KEY,
  TTS_VOICE: env.TTS_VOICE,
}
const guard = createModerator(config)
const port = Number(env.PORT || 4317)
const hosts = ['localhost:' + port, '127.0.0.1:' + port]
const allowed = (req) =>
  hosts.includes(req.headers.host) &&
  (!req.headers.origin || req.headers.origin === 'http://' + req.headers.host) &&
  req.headers['sec-fetch-site'] !== 'cross-site'
const dist = resolve('dist'),
  types = {
    '.js': 'text/javascript',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.md': 'text/plain; charset=utf-8',
  }
const dev = process.argv.includes('--dev')
  ? await (
      await import('vite')
    ).createServer({ server: { middlewareMode: true, hmr: false, host: '127.0.0.1' } })
  : null
let starts = []
function accept() {
  starts = starts.filter((t) => Date.now() - t < 60000)
  if (starts.length >= 45) return false
  starts.push(Date.now())
  return true
}
const server = createServer(async (req, res) => {
  const ac = new AbortController()
  res.on('close', () => {
    if (!res.writableEnded) ac.abort()
  })
  const end = (data, status = 200, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type })
    res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data))
  }
  try {
    if (!hosts.includes(req.headers.host)) return end({}, 403)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    const { pathname, searchParams: p } = new URL(req.url, 'http://localhost')
    if (!pathname.startsWith('/api/')) {
      if (dev) return dev.middlewares(req, res)
      const file = resolve(dist, '.' + (pathname === '/' ? '/index.html' : decodeURIComponent(pathname)))
      const mime = types[extname(file)]
      if (!file.startsWith(dist + sep) || !mime || !statSync(file, { throwIfNoEntry: false })?.isFile())
        return end({}, 404)
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400',
      })
      return createReadStream(file).pipe(res)
    }
    if (!allowed(req)) return end({}, 403)
    res.setHeader('Cache-Control', 'no-store')
    if (pathname === '/api/start')
      return end({
        policy: POLICY,
        voice: !!config.voice,
        model: !!config.MODEL_API_KEY,
        seed: sample('土星'),
      })
    if (pathname === '/api/reference' || pathname === '/api/illustrations') {
      const title = (p.get('title') || '').slice(0, 80)
      if (!title) return end({}, 400)
      const en = (p.get('en') || '').slice(0, 100)
      const hint = pathname === '/api/illustrations' ? (p.get('hint') || '').slice(0, 30) : ''
      return end(await thumbnail(guard, pathname, { title, en, hint }, ac.signal, config))
    }
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json'))
      return end({}, 400)
    if (!accept()) return end({ message: '请求较多，稍后再试' }, 429)
    const maxBytes = pathname === '/api/dossier/enrich' ? 84000 : 24000
    let size = 0,
      parts = []
    for await (const piece of req) {
      size += piece.length
      if (size > maxBytes) return end({}, 413)
      parts.push(piece)
    }
    const body = JSON.parse(Buffer.concat(parts))
    if (pathname === '/api/recheck') return end(await recheck(config,guard,body,ac.signal))
    if (pathname === '/api/dossier/enrich') return end(await enrich(config, guard, body, ac.signal))
    if (pathname === '/api/review-saved') {
      if (
        !Array.isArray(body.items) ||
        body.items.length > 24 ||
        body.items.some((i) => typeof i?.title !== 'string')
      )
        return end({}, 400)
      return end({ policy: POLICY, hidden: await guard.saved(body.items, ac.signal) })
    }
    if (pathname === '/api/questions') return end(await questions(config, guard, body, ac.signal))
    if (pathname === '/api/speak') {
      const text = String(body.text || '')
      if (!text || text.length > 900) return end({}, 400)
      await guard.speak(text, ac.signal)
      if (config.voice) {
        try {
          return end(await speech(config, text, ac.signal), 200, 'audio/wav')
        } catch {
          if (ac.signal.aborted) return
        }
      }
      // Only approved text may fall back to synthesis by the browser.
      res.writeHead(204)
      return res.end()
    }
    if (pathname === '/api/explore' || pathname === '/api/dossier') {
      const events = await reviewedStream(config, guard, pathname, body, ac.signal)
      if (ac.signal.aborted) return
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
      for (const event of events) res.write(JSON.stringify(event) + '\n')
      return res.end()
    }
    end({}, 404)
  } catch (error) {
    if (res.destroyed) return
    if (!res.headersSent && error instanceof ReviewError)
      return end({ code: error.code, message: error.message }, error.status)
    if (!res.headersSent) return end({}, 503)
    res.end(
      JSON.stringify({ kind: 'error', message: '暂时没找到可靠的条目。请换个关键词，或稍后重试。' }) + '\n'
    )
  }
})
attachMic(server, config.voice, allowed, accept)
server.listen(port, '127.0.0.1', () =>
  console.log('知域 Atlas · http://127.0.0.1:' + port, '生成', !!config.MODEL_API_KEY, '语音', !!config.voice)
)
