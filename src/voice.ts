import { requireReview, ReviewNotice } from './review'

// Single owner for audio output, the input device and pending provider replies.
export class Voice {
  private cleanup: () => void = () => {}
  private commit?: () => void
  private generation = 0
  constructor(
    private change: (phase: string, words?: string) => void,
    private fail: (msg: string) => void
  ) {}
  stop() {
    this.generation++
    this.cleanup()
    this.cleanup = () => {}
    this.commit = undefined
    this.status('')
  }
  private status(phase: string, words = '') {
    this.change(phase, words)
  }
  finish() {
    if (this.commit) this.commit()
    else this.stop()
  }
  async play(text: string) {
    this.stop()
    const id = this.generation
    const done = () => {
      if (id === this.generation) this.stop()
    }
    this.status('reading')
    let approved = false
    const ac = new AbortController()
    this.cleanup = () => ac.abort()
    try {
      const r = await fetch('/api/speak', {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      await requireReview(r)
      if (!r.ok) throw Error()
      if (this.generation !== id) return
      approved = true
      if (r.status !== 204) {
        const blob = await r.blob()
        if (this.generation !== id) return
        const url = URL.createObjectURL(blob)
        const audio = new Audio(url)
        this.cleanup = () => {
          audio.pause()
          URL.revokeObjectURL(url)
        }
        audio.onended = done
        audio.onerror = () => {
          if (id === this.generation) {
            this.fail('音频播放中断')
            done()
          }
        }
        await audio.play()
        return
      }
    } catch (error) {
      if (id !== this.generation) return
      if (!approved) {
        done()
        this.fail(error instanceof ReviewNotice ? error.message : '暂时无法播放讲解，请稍后重试')
        return
      }
      this.cleanup()
    }
    if (!window.speechSynthesis) {
      this.fail('当前浏览器暂时无法播放讲解')
      done()
      return
    }
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'zh-CN'
    u.rate = 1.04
    u.onend = done
    u.onerror = () => {
      if (id === this.generation) {
        done()
        this.fail('语音播放失败，请检查系统语音设置')
      }
    }
    this.cleanup = () => speechSynthesis.cancel()
    speechSynthesis.speak(u)
  }
  async listen(cloud: boolean, submit: (q: string) => void) {
    this.stop()
    const id = this.generation
    const lost = () => this.generation !== id
    const error = (m = '没听清，请再试一次') => {
      if (!lost()) {
        this.stop()
        this.fail(m)
      }
    }
    const accept = (s: string) => {
      if (lost()) return
      if (!s?.replace(/[\s，。！？,.?!]/g, '')) return error()
      this.stop()
      submit(s.trim().slice(0, 240))
    }
    this.status('connecting')
    if (!cloud) {
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      if (!SR) return error('浏览器不支持语音识别，请配置阿里云语音或使用 Chrome')
      const rec = new SR()
      rec.lang = 'zh-CN'
      rec.interimResults = true
      rec.onstart = () => {
        if (!lost()) this.status('listening')
      }
      rec.onresult = (e: any) => {
        if (lost()) return
        const r = e.results[0]
        if (r.isFinal) accept(r[0].transcript)
        else this.status('listening', r[0].transcript)
      }
      rec.onend = () => error()
      rec.onerror = () => error('无法识别语音，请检查麦克风权限与网络')
      this.cleanup = () => rec.abort()
      this.commit = () => rec.stop()
      try {
        rec.start()
      } catch {
        error()
      }
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext)
      return error('需要用 localhost 或 HTTPS 打开并允许麦克风')
    let mic: MediaStream | undefined,
      ws: WebSocket | undefined,
      ctx: AudioContext | undefined,
      rec: AudioWorkletNode | undefined
    let spoken = false,
      stopped = false
    function release() {
      mic?.getTracks().forEach((t) => t.stop())
      rec?.disconnect()
      void ctx?.close().catch(() => {})
    }
    const timer = setTimeout(() => error('聆听超时，点击麦克风重试'), 33000)
    this.cleanup = () => {
      clearTimeout(timer)
      release()
      ws?.close()
    }
    try {
      ctx = new AudioContext({ sampleRate: 16000 })
      await ctx.resume()
      if (lost()) return
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true },
      })
      if (lost()) return release()
      await ctx.audioWorklet.addModule('/mic.js')
      if (lost()) return release()
      rec = new AudioWorkletNode(ctx, 'recorder')
      const source = ctx.createMediaStreamSource(mic)
      ws = new WebSocket(
        (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/api/listen'
      )
      rec.port.onmessage = (e) => {
        if (lost() || stopped || ws?.readyState !== 1) return
        ws.send(e.data)
      }
      ws.onclose = () => error('语音连接已断开，请重试')
      ws.onmessage = ({ data }) => {
        if (lost()) return
        const msg = JSON.parse(data)
        if (msg.kind === 'ready') {
          source.connect(rec!)
          rec!.connect(ctx!.destination)
          this.status('listening')
          this.commit = () => {
            if (!spoken) {
              this.stop()
              return
            }
            stopped = true
            release()
            ws?.send('end')
            this.status('recognizing')
            this.commit = undefined
          }
        } else if (msg.kind === 'partial' && !stopped) {
          spoken = true
          this.status('listening', msg.text)
        } else if (msg.kind === 'final') accept(msg.text)
        else if (msg.kind === 'error') error()
      }
    } catch (e) {
      error(
        (e as Error).name === 'NotAllowedError'
          ? '麦克风未授权，请在浏览器里允许访问'
          : '无法启动麦克风，请检查设备'
      )
    }
  }
}
