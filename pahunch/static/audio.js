export class LiveAudio {
  constructor({onLevel, onSilence}) {
    this.onLevel = onLevel;
    this.onSilence = onSilence;
    this.sources = new Set();
    this.nextStart = 0;
    this.closed = false;
  }

  async open(onFrame) {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      throw new Error("Use a microphone-enabled browser on localhost or HTTPS.");
    }
    this.context = new AudioContext({latencyHint: "interactive"});
    try {
      const resume = this.context.resume();
      const microphone = navigator.mediaDevices.getUserMedia({
        audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true},
      }).then((stream) => {
        if (this.closed) stream.getTracks().forEach((track) => track.stop());
        else this.stream = stream;
      });
      await Promise.all([resume, microphone, this.context.audioWorklet.addModule("/static/capture.js")]);
      if (this.closed) return;
      this.input = this.context.createMediaStreamSource(this.stream);
      this.capture = new AudioWorkletNode(this.context, "pcm-recorder", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      });
      this.capture.port.onmessage = ({data}) => {
        this.onLevel(data.rms);
        onFrame(data.pcm);
      };
      this.input.connect(this.capture);
      this.capture.connect(this.context.destination);
    } catch (error) {
      this.close();
      if (error.name === "NotAllowedError") {
        throw new Error("Microphone permission is required to use Gemini Live.");
      }
      throw error;
    }
  }

  play(pcm) {
    if (this.closed || !pcm.byteLength || pcm.byteLength % 2) return 0;
    const samples = new DataView(pcm);
    const buffer = this.context.createBuffer(1, samples.byteLength / 2, 24000);
    const output = buffer.getChannelData(0);
    for (let index = 0; index < output.length; index += 1) {
      output[index] = samples.getInt16(index * 2, true) / 32768;
    }

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    this.sources.add(source);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
      if (!this.sources.size) this.onSilence();
    };
    const now = this.context.currentTime;
    const start = this.nextStart > now ? this.nextStart : now + .025;
    source.start(start);
    this.nextStart = start + buffer.duration;
    return (start - now) * 1000;
  }

  interrupt() {
    const wasPlaying = this.sources.size > 0;
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
    this.nextStart = 0;
    if (wasPlaying) this.onSilence();
    return wasPlaying;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.interrupt();
    if (this.capture) {
      this.capture.port.onmessage = null;
      this.capture.disconnect();
    }
    this.input?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.context && this.context.state !== "closed") this.context.close().catch(() => {});
  }
}
