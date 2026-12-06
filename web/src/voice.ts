type VoiceEvents = {
  status: (status: 'connecting' | 'ready' | 'idle' | 'switching') => void
  caption: (value: string, epoch?: number) => void
  latency: (value: number | null) => void
  error: (value: string) => void
}
type Message = { type: string; text?: string; epoch?: number }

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
        if (!this.ready || this.muted || this.socket?.readyState !== WebSocket.OPEN) return
        if (this.socket.bufferedAmount > 64000) {
          this.events.error('The connection could not keep up with microphone audio.')
          this.stop()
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
      this.events.error(error instanceof Error ? error.message : 'Microphone unavailable.')
      this.stop()
    }
  }

  connect(voice: string, epoch: number) {
    if (!this.stream) return
    this.socket?.close()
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
    const ws = new WebSocket(url)
    this.socket = ws
    ws.binaryType = 'arraybuffer'
    window.clearTimeout(this.timeout)
    this.timeout = window.setTimeout(() => {
      this.events.error('Gemini Live setup timed out.')
      this.stop()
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
        case 'caption':
          this.caption = (this.caption + (msg.text || '')).slice(-800)
          this.events.caption(this.caption, epoch)
          break
        case 'interrupted':
          this.clearAudio()
          this.caption = ''
          this.events.caption('')
          break
        case 'turn':
          this.caption = ''
          break
        case 'switch':
          this.connect(voice, msg.epoch || epoch)
          break
        case 'error':
          this.events.error(msg.text || 'The call ended.')
          this.stop()
      }
    }
    ws.onclose = () => {
      if (this.socket !== ws) return
      this.events.error('The voice connection closed. Start a call to reconnect.')
      this.stop()
    }
  }

  ask(text: string) {
    if (this.ready && this.socket?.readyState === WebSocket.OPEN) {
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
