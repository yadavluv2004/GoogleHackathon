class PCMRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(320);
    this.offset = 0;
    this.phase = 0;
    this.total = 0;
    this.count = 0;
    this.power = 0;
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples) return true;
    for (const sample of samples) {
      this.phase += 16000;
      this.total += sample;
      this.count += 1;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const value = Math.max(-1, Math.min(1, this.total / this.count));
      this.frame[this.offset++] = Math.round(value * (value < 0 ? 32768 : 32767));
      this.power += value * value;
      this.total = 0;
      this.count = 0;
      if (this.offset === this.frame.length) {
        const pcm = this.frame.buffer;
        this.port.postMessage({pcm, rms: Math.sqrt(this.power / this.frame.length)}, [pcm]);
        this.frame = new Int16Array(320);
        this.offset = 0;
        this.power = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-recorder", PCMRecorder);
