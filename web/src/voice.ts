export type TranscriptLine = { role: 'user' | 'assistant'; text: string; language?: string }
type VoiceEvents = {
  transcript: (lines: TranscriptLine[]) => void
  feedback: (value: string) => void
  status: (status: 'connecting' | 'ready' | 'idle' | 'switching') => void
  caption: (value: string, epoch?: number) => void
  latency: (value: number | null) => void
  error: (value: string) => void
}
type Message = { type: string; text?: string; epoch?: number; language?: string; finished?: boolean }

export class LiveCall {
  private socket: WebSocket | null = null
  private audio: AudioContext | null = null
  private stream: MediaStream | null = null
  private sources = new Set<AudioBufferSourceNode>()
  private nextAudio = 0
  private caption = ''
  private ready = false
  private version = 0
  private speechAt = 0
  private firstResponse = false
  private muted = false
  private timeout?: number
  private epoch?: number
  private lines: TranscriptLine[] = []
  private pending: Partial<Record<TranscriptLine['role'], TranscriptLine>> = {}
  private speaking = false

  constructor(private events: VoiceEvents) {}

  async start(voice: string, epoch: number) {
    this.stop(false)
    const version = this.version
    this.events.status('connecting')
    try {
      const audio = new AudioContext()
      this.audio = audio
      await audio.resume()
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
      if (version !== this.version) { stream.getTracks().forEach(track => track.stop()); return }
      this.stream = stream
      await audio.audioWorklet.addModule('/capture-worklet.js')
      if (version !== this.version) return
      const input = audio.createMediaStreamSource(stream)
      const capture = new AudioWorkletNode(audio, 'pcm-recorder')
      const silent = audio.createGain()
      silent.gain.value = 0
      input.connect(capture).connect(silent).connect(audio.destination)
      capture.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        if (!this.ready || this.muted || this.speaking || this.socket?.readyState !== WebSocket.OPEN) return
        if (this.socket.bufferedAmount > 64000) {
          this.stop()
          this.events.error('The connection could not keep up with microphone audio.')
          return
        }
        const samples = new Int16Array(event.data)
        let power = 0
        for (const sample of samples) power += sample * sample
        if (power / samples.length > 450000) {
          this.speechAt = performance.now()
          this.firstResponse = true
        }
        this.socket.send(event.data)
      }
      this.connect(voice, epoch)
    } catch (error) {
      if (version !== this.version) return
      this.stop()
      this.events.error(error instanceof Error ? error.message : 'Microphone unavailable.')
    }
  }

  connect(voice: string, epoch: number) {
    if (!this.stream) return
    this.socket?.close()
    this.flushTranscript()
    if (this.epoch !== epoch) this.resetTranscript()
    this.epoch = epoch
    this.ready = false
    this.clearAudio()
    this.events.caption('')
    this.events.latency(null)
    this.caption = ''
    this.speechAt = 0
    this.firstResponse = false
    this.events.status('switching')
    const url = new URL('/api/live', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('voice', voice)
    const history = this.lines.slice(-8).map(line => ({ role: line.role, text: line.text.slice(-400) }))
    if (history.length) url.searchParams.set('resume', '1')
    const ws = new WebSocket(url)
    this.socket = ws
    ws.binaryType = 'arraybuffer'
    if (history.length) ws.onopen = () => ws.send(JSON.stringify({ type: 'resume', epoch, history }))
    window.clearTimeout(this.timeout)
    this.timeout = window.setTimeout(() => {
      this.stop()
      this.events.error('Gemini Live setup timed out.')
    }, 18000)
    ws.onmessage = ({ data }) => {
      if (this.socket !== ws) return
      if (data instanceof ArrayBuffer) { if (this.ready) this.play(data); return }
      const msg = JSON.parse(data) as Message
      switch (msg.type) {
        case 'ready':
          if (msg.epoch !== epoch) { this.connect(voice, msg.epoch || epoch); return }
          window.clearTimeout(this.timeout)
          this.ready = true
          this.events.status('ready')
          break
        case 'transcript':
          this.record('user', msg.text || '', msg.language, msg.finished)
          break
        case 'feedback':
          this.events.feedback(msg.text || 'Review the current action.')
          break
        case 'notice':
          this.flushTranscript()
          this.record('assistant', msg.text || '', undefined, true)
          this.speakNotice(msg.text || '')
          break
        case 'caption':
          this.record('assistant', msg.text || '', msg.language, msg.finished)
          this.caption = (this.caption + (msg.text || '')).slice(-800)
          this.events.caption(this.caption, epoch)
          break
        case 'interrupted':
          this.flushTranscript()
          this.clearAudio()
          this.caption = ''
          this.events.caption('')
          break
        case 'turn':
          this.flushTranscript()
          this.caption = ''
          break
        case 'switch':
          this.connect(voice, msg.epoch || epoch)
          break
        case 'error':
          this.stop()
          this.events.error(msg.text || 'The call ended.')
      }
    }
    ws.onclose = () => {
      if (this.socket !== ws) return
      this.stop()
      this.events.error('The voice connection closed. Start a call to reconnect.')
    }
  }

  ask(text: string) {
    if (this.ready && this.socket?.readyState === WebSocket.OPEN) {
      this.flushTranscript()
      this.record('user', text.replace(/\b[0-9]{4}\b/g, '[code hidden]'), undefined, true)
      this.caption = ''
      this.events.caption('')
      this.speechAt = performance.now()
      this.firstResponse = true
      this.socket.send(JSON.stringify({ type: 'text', text }))
    }
  }

  mute(value: boolean) {
    this.muted = value
    if (value && this.ready && this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'mute' }))
    }
  }

  stop(notify = true) {
    this.version++
    window.clearTimeout(this.timeout)
    this.ready = false
    this.muted = false
    this.speaking = false
    window.speechSynthesis?.cancel()
    this.flushTranscript()
    const socket = this.socket
    this.socket = null
    socket?.close()
    this.clearAudio()
    this.stream?.getTracks().forEach(track => track.stop())
    this.stream = null
    void this.audio?.close()
    this.audio = null
    if (notify) this.events.status('idle')
  }

  resetTranscript() {
    this.lines = []
    this.pending = {}
    this.caption = ''
    this.events.caption('')
    this.publishTranscript()
  }

  speakNotice(text: string) {
    this.events.feedback(text)
    if (!text || !window.speechSynthesis) return
    this.clearAudio()
    window.speechSynthesis.cancel()
    const message = new SpeechSynthesisUtterance(text)
    message.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : /[\u0B80-\u0BFF]/.test(text) ? 'ta-IN' : 'en-IN'
    this.speaking = true
    message.onend = message.onerror = () => { this.speaking = false }
    window.speechSynthesis.speak(message)
  }

  private record(role: TranscriptLine['role'], chunk: string, language?: string, finished = false) {
    const current = this.pending[role]
    const text = ((current?.text || '') + chunk).slice(-1400)
    if (text.trim()) this.pending[role] = { role, text, language: language || current?.language }
    if (finished && this.pending[role]) {
      this.lines = [...this.lines, this.pending[role]!].slice(-40)
      delete this.pending[role]
    }
    this.publishTranscript()
  }

  private flushTranscript() {
    for (const role of ['user', 'assistant'] as const) {
      if (this.pending[role]) this.record(role, '', undefined, true)
    }
  }

  private publishTranscript() {
    this.events.transcript([...this.lines, ...Object.values(this.pending)])
  }

  private clearAudio() {
    for (const source of this.sources) source.stop()
    this.sources.clear()
    this.nextAudio = 0
  }

  private play(data: ArrayBuffer) {
    const audio = this.audio
    if (!audio || !data.byteLength || data.byteLength % 2 !== 0) return
    const pcm = new Int16Array(data)
    const sample = audio.createBuffer(1, pcm.length, 24000)
    const channel = sample.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768
    const source = audio.createBufferSource()
    source.buffer = sample
    source.connect(audio.destination)
    const at = Math.max(audio.currentTime + 0.035, this.nextAudio)
    if (at - audio.currentTime > 3) return
    this.sources.add(source)
    source.onended = () => this.sources.delete(source)
    source.start(at)
    this.nextAudio = at + sample.duration
    if (this.firstResponse && this.speechAt) {
      this.events.latency(Math.round(performance.now() - this.speechAt + (at - audio.currentTime) * 1000))
      this.firstResponse = false
    }
  }
}
