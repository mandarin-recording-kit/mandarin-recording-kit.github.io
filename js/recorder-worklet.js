// AudioWorklet processor: mono capture at the context's native sample rate.
// Averages all input channels (Safari can deliver stereo even when mono is asked for).
// Messages in: {type: "start"} | {type: "stop"}. Out: {type: "level", peak, channels, frames} (frames: all
// frames received since the node was created, recording or not, for the warm-up gate),
// {type: "chunk", samples: Float32Array}, {type: "stopped", channels}.

const LEVEL_EVERY = 1024; // frames between level messages
const CHUNK_FRAMES = 4800;

class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.chunk = new Float32Array(CHUNK_FRAMES);
    this.filled = 0;
    this.peak = 0;
    this.sinceLevel = 0;
    this.totalFrames = 0;
    this.channels = 0; // most channels seen on the input since the last "stopped"
    this.port.onmessage = (e) => {
      if (e.data.type === "start") {
        this.recording = true;
        this.filled = 0;
        this.channels = 0;
      } else if (e.data.type === "stop") {
        this.flush();
        this.recording = false;
        this.port.postMessage({ type: "stopped", channels: this.channels });
      }
    };
  }

  flush() {
    if (this.filled > 0) {
      const out = this.chunk.slice(0, this.filled);
      this.port.postMessage({ type: "chunk", samples: out }, [out.buffer]);
      this.filled = 0;
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const frames = input[0].length;
    const n = input.length;
    if (n > this.channels) this.channels = n;
    for (let i = 0; i < frames; i++) {
      let s = 0;
      for (let c = 0; c < n; c++) s += input[c][i];
      s /= n;
      const a = s < 0 ? -s : s;
      if (a > this.peak) this.peak = a;
      if (this.recording) {
        this.chunk[this.filled++] = s;
        if (this.filled === CHUNK_FRAMES) this.flush();
      }
    }
    this.sinceLevel += frames;
    this.totalFrames += frames;
    if (this.sinceLevel >= LEVEL_EVERY) {
      this.port.postMessage({ type: "level", peak: this.peak, channels: n, frames: this.totalFrames });
      this.peak = 0;
      this.sinceLevel = 0;
    }
    return true;
  }
}

registerProcessor("recorder-processor", RecorderProcessor);
