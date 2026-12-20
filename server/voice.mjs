import { WebSocketServer, WebSocket } from 'ws'
import { randomUUID } from 'node:crypto'
// Same DashScope ASR and streaming WAV protocol as BOT-A. Do not retain audio.
export async function speech(config, text, signal) {
  if (!config.voice || !text) throw Error('Unavailable')
  const r = await fetch(
    'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
      headers: {
        'X-DashScope-SSE': 'enable',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + config.voice,
      },
      body: JSON.stringify({
        model: 'qwen3-tts-flash',
        input: { text: text.slice(0, 220), voice: config.TTS_VOICE || 'Cherry', language_type: 'Chinese' },
      }),
    }
  )
  if (!r.ok) throw Error('Speech ' + r.status)
  const decoder = new TextDecoder(),
    parts = []
  let pending = '',
    size = 0
  for await (const chunk of r.body) {
    size += chunk.length
    if (size > 6000000) throw Error('Too long')
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const raw = line.slice(5).trim()
      if (!raw || raw === '[DONE]') continue
      const bytes = JSON.parse(raw).output?.audio?.data
      if (bytes) parts.push(Buffer.from(bytes, 'base64'))
    }
  }
  const wav = Buffer.concat(parts)
  if (wav.length < 48 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 36, 40) !== 'data')
    throw Error('Invalid audio')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.writeUInt32LE(wav.length - 44, 40)
  return wav
}

export function attachMic(server, key, allowed, accept) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16384 })
  server.on('upgrade', (req, socket, head) => {
    if (
      req.url !== '/api/listen' ||
      !allowed(req) ||
      !req.headers.origin ||
      !key ||
      wss.clients.size >= 2 ||
      !accept()
    )
      return socket.destroy()
    wss.handleUpgrade(req, socket, head, (client) => {
      const remote = new WebSocket(
        'wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3-asr-flash-realtime',
        { headers: { Authorization: 'Bearer ' + key }, handshakeTimeout: 8000 }
      )
      const event = (type, data = {}) =>
        remote.readyState === 1 && remote.send(JSON.stringify({ type, event_id: randomUUID(), ...data }))
      const emit = (kind, text = '') => client.readyState === 1 && client.send(JSON.stringify({ kind, text }))
      const timer = setTimeout(() => {
        emit('error')
        client.close()
      }, 32000)
      let ready = false,
        received = 0
      client.on('close', () => {
        clearTimeout(timer)
        remote.close()
      })
      client.on('error', () => client.close())
      client.on('message', (pcm, binary) => {
        if (!ready) return
        if (!binary) {
          if (pcm.toString() === 'end') event('input_audio_buffer.commit')
          return
        }
        received += pcm.length
        if (received > 1024000) return client.close()
        event('input_audio_buffer.append', { audio: pcm.toString('base64') })
      })
      remote.on('message', (bytes) => {
        let msg
        try {
          msg = JSON.parse(bytes.toString())
        } catch {
          return
        }
        switch (msg.type) {
          case 'session.created':
            event('session.update', {
              session: {
                input_audio_format: 'pcm',
                sample_rate: 16000,
                input_audio_transcription: { language: 'zh' },
                turn_detection: { type: 'server_vad', threshold: 0.58, silence_duration_ms: 950 },
              },
            })
            break
          case 'session.updated':
            ready = true
            emit('ready')
            break
          case 'conversation.item.input_audio_transcription.text':
            emit('partial', (msg.text || '') + (msg.stash || ''))
            break
          case 'conversation.item.input_audio_transcription.completed':
            emit('final', msg.transcript?.trim())
            client.close()
            break
          case 'error':
          case 'conversation.item.input_audio_transcription.failed':
            emit('error')
            client.close()
        }
      })
      remote.on('error', () => client.close())
      remote.on('close', () => client.close())
    })
  })
}
