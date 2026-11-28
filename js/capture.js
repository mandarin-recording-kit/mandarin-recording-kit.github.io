// Microphone capture: getUserMedia without AGC/echo/noise processing, PCM through an AudioWorklet.
// Browser only. open() must be called from a user gesture (iOS Safari).
import { floatToInt16 } from "./wav.js";

export const AUDIO_CONSTRAINTS = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 1,
};

export class Capture {
  constructor({ onLevel = () => {}, onInterrupt = () => {} } = {}) {
    this.onLevel = onLevel;
    this.onInterrupt = onInterrupt;
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.chunks = [];
    this.recording = false;
    this.settings = null;
    this.stopWaiter = null;
    this.lastChannels = 0;
  }

  get isOpen() {
    return Boolean(this.stream && this.stream.getAudioTracks().every((t) => t.readyState === "live"));
  }

  async open() {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const resumed = this.ctx.resume(); // inside the gesture; awaited below
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
    } catch (e) {
      throw new Error(`The microphone could not be opened (${e.name}: ${e.message}). Allow microphone access for this page and try again.`);
    }
    await resumed;
    const track = this.stream.getAudioTracks()[0];
    this.settings = track.getSettings();
    track.addEventListener("ended", () => this.onInterrupt("The microphone was disconnected or taken by another app."));
    this.ctx.addEventListener("statechange", () => {
      if (this.ctx.state !== "running") this.onInterrupt(`The audio system stopped (${this.ctx.state}), for example a call or another app took it.`);
    });
    try {
      await this.ctx.audioWorklet.addModule(new URL("./recorder-worklet.js", import.meta.url));
    } catch (e) {
      throw new Error(`The audio worklet could not be loaded (${e.message}).`);
    }
    this.node = new AudioWorkletNode(this.ctx, "recorder-processor");
    this.node.port.onmessage = (e) => this.handle(e.data);
    const silent = this.ctx.createGain();
    silent.gain.value = 0; // keeps the node pulled by the graph without playing the mic
    this.ctx.createMediaStreamSource(this.stream).connect(this.node);
    this.node.connect(silent).connect(this.ctx.destination);
  }

  handle(m) {
    if (m.type === "level") {
      this.lastChannels = m.channels;
      this.onLevel(m.peak);
    } else if (m.type === "chunk") {
      if (this.recording) this.chunks.push(m.samples);
    } else if (m.type === "stopped" && this.stopWaiter) {
      this.stopWaiter(m.channels);
      this.stopWaiter = null;
    }
  }

  get sampleRate() {
    return this.ctx.sampleRate;
  }

  async start() {
    if (!this.isOpen) throw new Error("The microphone is not open. Reload the page and start again.");
    if (this.ctx.state !== "running") await this.ctx.resume();
    this.settings = this.stream.getAudioTracks()[0].getSettings();
    this.chunks = [];
    this.recording = true;
    this.node.port.postMessage({ type: "start" });
  }

  // Resolves with {int16, sampleRate, settings, channels} (channels: input channels the worklet saw).
  async stop() {
    const channels = await new Promise((resolve) => {
      this.stopWaiter = resolve;
      this.node.port.postMessage({ type: "stop" });
      setTimeout(() => resolve(this.lastChannels), 2000); // the worklet is gone after an interruption
    });
    this.recording = false;
    let total = 0;
    for (const c of this.chunks) total += c.length;
    const all = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) {
      all.set(c, off);
      off += c.length;
    }
    this.chunks = [];
    return { int16: floatToInt16(all), sampleRate: this.ctx.sampleRate, settings: this.settings, channels };
  }
}

// dBFS of a worklet peak (0..1) for the meter, floored at -60.
export function meterDb(peak) {
  return peak <= 0 ? -60 : Math.max(-60, 20 * Math.log10(peak));
}
