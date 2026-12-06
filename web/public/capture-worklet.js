class PCMRecorder extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    this.phase = 0
    this.total = 0
    this.count = 0
    this.frame = new Int16Array(320)
    this.index = 0
  }
  process(inputs) {
    const input = inputs[0]?.[0]
    if (!input) return true
    for (const value of input) {
      this.total += value
      this.count++
      this.phase++
      if (this.phase < this.ratio) continue
      this.phase -= this.ratio
      const average = Math.max(-1, Math.min(1, this.total / this.count))
      this.frame[this.index++] = average * (average < 0 ? 32768 : 32767)
      this.total = 0
      this.count = 0
      if (this.index === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer])
        this.frame = new Int16Array(320)
        this.index = 0
      }
    }
    return true
  }
}
registerProcessor('pcm-recorder', PCMRecorder)
