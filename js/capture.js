// Microphone capture: getUserMedia without AGC/echo/noise processing, PCM through an AudioWorklet.
// Browser only. open() must be called from a user gesture (iOS Safari).
import { floatToInt16 } from "./wav.js";
import { WarmupGate, warmupMessage } from "./warmup.js";

export const AUDIO_CONSTRAINTS = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 1,
};

// The audio inputs of an enumerateDevices() list, as {deviceId, label}.
export function audioInputs(devices) {
  return devices.filter((d) => d.kind === "audioinput").map((d) => ({ deviceId: d.deviceId, label: d.label || "(unnamed input)" }));
}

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
    this.gate = new WarmupGate(0); // sample rate set in open()
    this.source = null;
    this.inputs = []; // audio inputs for the picker
    this.revision = 0; // raised whenever the gate, the input or the list changes; pages poll it to redraw
    this.muted = false;
    this.hidden = false;
    this.startEvent = null;
    this.eventsInTake = []; // every capture event that armed the gate since the take started: {at: ISO time, cause}
    this.endedHandler = null; // the active track's "ended" listener, removed while the picker switches
    this.knownTrackId = ""; // the active track's deviceId when the last devicechange was judged
    this.input = null; // {label, sampleRate, channelCount} of the track at take start
  }

  // The audio track's own label and deviceId, empty if the browser gives none.
  get inputLabel() {
    const t = this.stream && this.stream.getAudioTracks()[0];
    return t ? t.label : "";
  }

  // The active track's reported sample rate, or null when the browser does not say.
  get inputRate() {
    const t = this.stream && this.stream.getAudioTracks()[0];
    return t ? t.getSettings().sampleRate ?? null : null;
  }

  get inputId() {
    const t = this.stream && this.stream.getAudioTracks()[0];
    return t ? t.getSettings().deviceId || "" : "";
  }

  warmup() {
    return this.gate.state(Date.now());
  }

  // The last capture event as {at: ISO time, cause}, or null before the microphone is open.
  lastEvent() {
    const s = this.warmup();
    return s.armedAt === null ? null : { at: new Date(s.armedAt).toISOString(), cause: s.cause };
  }

  arm(cause) {
    const now = Date.now();
    this.gate.arm(cause, now);
    if (this.recording) this.eventsInTake.push({ at: new Date(now).toISOString(), cause });
    this.revision++;
  }

  // Resumes a context that is not running (a tap on "Resume microphone", or a take starting). That is a capture
  // event: frames restart, and the statechange event may come after the code that awaits resume() continues.
  async resume() {
    if (this.ctx.state === "running") return;
    await this.ctx.resume();
    this.arm("context-running");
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
    this.gate.sampleRate = this.ctx.sampleRate;
    let before = this.ctx.state;
    this.ctx.addEventListener("statechange", () => {
      const now = this.ctx.state;
      if (now !== "running") this.onInterrupt(`The audio system stopped (${now}), for example a call or another app took it.`);
      else if (before === "suspended" || before === "interrupted") this.arm("context-running");
      before = now;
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
    this.node.connect(silent).connect(this.ctx.destination);
    this.attach(this.stream);
    navigator.mediaDevices.addEventListener("devicechange", () => this.onDeviceChange());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.hidden = true;
      else if (this.hidden) {
        this.hidden = false;
        this.arm("visible");
      }
    });
    this.arm("open");
    await this.refreshInputs();
  }

  // Connects a microphone stream to the worklet and watches its track.
  attach(stream) {
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    this.settings = track.getSettings();
    this.muted = false;
    this.endedHandler = () => this.onInterrupt("The microphone was disconnected or taken by another app.");
    this.knownTrackId = this.inputId;
    track.addEventListener("ended", this.endedHandler);
    track.addEventListener("mute", () => (this.muted = true));
    track.addEventListener("unmute", () => {
      if (this.muted) this.arm("unmute");
      this.muted = false;
    });
    this.source = this.ctx.createMediaStreamSource(stream);
    this.source.connect(this.node);
  }

  async refreshInputs() {
    try {
      this.inputs = audioInputs(await navigator.mediaDevices.enumerateDevices());
    } catch {
      this.inputs = [];
    }
    this.revision++;
  }

  // A devicechange re-arms the gate only when the audio inputs listed or the active track's deviceId changed:
  // headphones reconnecting or a camera appearing do not move the microphone.
  async onDeviceChange() {
    const key = (ids, track) => `${[...ids].sort().join(",")}|${track}`;
    const before = key(this.inputs.map((d) => d.deviceId), this.knownTrackId);
    await this.refreshInputs();
    this.knownTrackId = this.inputId;
    if (key(this.inputs.map((d) => d.deviceId), this.knownTrackId) !== before) this.arm("devicechange");
  }

  // Microphone picker: reopens the capture on another input. The old stream stays until the new one opens.
  async switchDevice(deviceId) {
    // A second getUserMedia can end the old track before attach(); that end is part of the switch, not an interruption.
    const old = this.stream.getAudioTracks()[0];
    old.removeEventListener("ended", this.endedHandler);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...AUDIO_CONSTRAINTS, deviceId: { exact: deviceId } } });
    } catch (e) {
      old.addEventListener("ended", this.endedHandler);
      if (old.readyState === "ended") this.endedHandler();
      throw new Error(`That microphone could not be opened (${e.name}: ${e.message}). The previous one stays in use.`);
    }
    this.source.disconnect();
    for (const t of this.stream.getTracks()) t.stop();
    this.attach(stream);
    this.arm("devicechange");
  }

  handle(m) {
    if (m.type === "level") {
      this.lastChannels = m.channels;
      this.gate.addFrames(m.frames, Date.now());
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

  // Refuses while the warm-up gate is closed. Resolves with {lastEvent, input}: the last capture event
  // and the track's label, sampleRate and channelCount, as they were at take start.
  async start() {
    if (!this.isOpen) throw new Error("The microphone is not open. Reload the page and start again.");
    await this.resume();
    const warm = this.warmup();
    if (!warm.ready) throw new Error(warmupMessage(warm));
    const track = this.stream.getAudioTracks()[0];
    this.settings = track.getSettings();
    this.input = { label: track.label || "", sampleRate: this.settings.sampleRate ?? null, channelCount: this.settings.channelCount ?? null };
    this.startEvent = this.lastEvent();
    this.chunks = [];
    this.eventsInTake = [];
    this.recording = true;
    this.node.port.postMessage({ type: "start" });
    return { lastEvent: this.startEvent, input: this.input };
  }

  // Resolves with {int16, sampleRate, settings, channels, lastEvent, input, eventsInTake}
  // (channels: input channels the worklet saw; lastEvent and input as start() returned them;
  // eventsInTake: [{at, cause}], every capture event after the take started, so the take may be shifted).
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
    return {
      int16: floatToInt16(all), sampleRate: this.ctx.sampleRate, settings: this.settings, channels,
      lastEvent: this.startEvent, input: this.input,
      eventsInTake: [...this.eventsInTake],
    };
  }
}

// dBFS of a worklet peak (0..1) for the meter, floored at -60.
export function meterDb(peak) {
  return peak <= 0 ? -60 : Math.max(-60, 20 * Math.log10(peak));
}
