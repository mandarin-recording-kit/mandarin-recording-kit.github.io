// Warm-up gate for the microphone. Pure logic, no DOM.
// WebKit can record 5.26 % sharp for up to about 20 s after the microphone opens or the input changes
// (docs/plan-proposals/kit-capture-rate.md), so recording waits until WARMUP_S have passed since the
// last such event and the audio has really been flowing.
export const WARMUP_S = 30; // the same number as WARMUP_S in src/mpm/kit/export.py (a test pins them)
export const WARMUP_MIN_FRAMES_S = 25; // seconds of audio frames that must have reached the worklet since the event
export const WARMUP_STALL_S = 5; // no new frames for this long during the warm-up: the microphone delivers nothing
export const CAUSES = ["open", "devicechange", "unmute", "context-running", "visible"];
// What the countdown sentence says about each cause.
export const CAUSE_TEXT = {
  open: "after the microphone opened",
  devicechange: "after a device change",
  unmute: "after the microphone was muted and came back",
  "context-running": "after the audio system restarted",
  visible: "after you came back to the page",
};

export class WarmupGate {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.cause = null;
    this.armedAt = null; // ms
    this.total = 0; // cumulative frames the worklet has reported
    this.base = 0; // total at the last arm
    this.lastAdvanceAt = null; // ms of the last report that raised total
  }

  // A capture event: the clock and the frame count start again.
  arm(cause, atMs) {
    this.cause = cause;
    this.armedAt = atMs;
    this.base = this.total;
    this.lastAdvanceAt = atMs;
  }

  addFrames(totalFrames, atMs) {
    if (totalFrames > this.total) {
      this.total = totalFrames;
      this.lastAdvanceAt = atMs;
    }
  }

  state(nowMs) {
    if (this.armedAt === null) return { ready: false, remainingS: WARMUP_S, cause: null, armedAt: null, stalled: false };
    const timeLeftS = WARMUP_S - (nowMs - this.armedAt) / 1000;
    const framesLeftS = WARMUP_MIN_FRAMES_S - (this.total - this.base) / this.sampleRate;
    const ready = timeLeftS <= 0 && framesLeftS <= 0;
    const stalled = !ready && nowMs - this.lastAdvanceAt >= WARMUP_STALL_S * 1000;
    return { ready, remainingS: ready ? 0 : Math.ceil(Math.max(timeLeftS, framesLeftS, 0)), cause: this.cause, armedAt: this.armedAt, stalled };
  }
}

// The one sentence the pages show while the gate is closed; "" when ready.
export function warmupMessage(s) {
  if (s.ready) return "";
  if (s.stalled) return "The microphone is not delivering sound. Press Resume microphone. If that does not help, reload the page.";
  return `Getting the microphone ready${CAUSE_TEXT[s.cause] ? ` ${CAUSE_TEXT[s.cause]}` : ""}: ${s.remainingS} s. Recordings in the first half minute can come out at the wrong pitch.`;
}
