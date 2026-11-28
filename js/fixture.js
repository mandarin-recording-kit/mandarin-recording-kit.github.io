// Tone-generator fixture maths (PLAN P1 acceptance). Pure functions, no DOM.
import { rmsDbfs, toneDbfs, peakDbfs, CLIP_DBFS, FLOOR_DBFS } from "./levels.js";

export const FIXTURE_STEPS_DB = [0, -6, -12];
export const FIXTURE_TOLERANCE_DB = 1;
export const FIXTURE_SECONDS = 3;
export const FIXTURE_HZ = 1000;
// The same numbers as EDGE_S, TONE_MIN_DBFS, TARGET_LOW_DBFS and TARGET_HIGH_DBFS in src/mpm/kit/export.py (a test pins them).
export const FIXTURE_EDGE_S = 0.25; // trimmed from each end of a step before its level is measured
export const FIXTURE_TONE_MIN_DBFS = -60; // a tone below this is not there (noise in the 1 kHz bin sits at about -70)
export const FIXTURE_TARGET_DBFS = -12; // where step 1's peak should sit
export const FIXTURE_TARGET_LOW_DBFS = -15;
export const FIXTURE_TARGET_HIGH_DBFS = -9;
// Frequency check: WebKit can record 5.26 % sharp for a while after the microphone opens, which a level
// check does not see. The same maths as check-level in src/mpm/kit/export.py; a parity test compares the windows.
export const FIXTURE_FREQ_TOLERANCE = 0.005; // a window fails when it is more than 0.5 % (5 Hz) off 1000 Hz
export const FIXTURE_FREQ_WINDOW_S = 0.1;
const FREQ_COARSE = { from: 900, to: 1100, step: 4 };
const FREQ_FINE = { half: 4, step: 0.25 };
const SINE_PEAK_OVER_RMS_DB = 20 * Math.log10(Math.SQRT2);

// Gain for a step, relative to the user-set base gain.
export function stepGain(baseGain, db) {
  return baseGain * Math.pow(10, db / 20);
}

// |sum x[k] w[k] exp(-2 pi i f k / sampleRate)| for a windowed block, f in Hz.
function magnitude(xw, sampleRate, f) {
  const d = (2 * Math.PI * f) / sampleRate;
  const cd = Math.cos(d);
  const sd = Math.sin(d);
  let c = 1; // cos(d k) and sin(d k) by rotation: no trig call per sample
  let s = 0;
  let re = 0;
  let im = 0;
  for (let k = 0; k < xw.length; k++) {
    re += xw[k] * c;
    im -= xw[k] * s;
    const nc = c * cd - s * sd;
    s = s * cd + c * sd;
    c = nc;
  }
  return Math.hypot(re, im);
}

function argmaxFreq(xw, sampleRate, from, count, step) {
  let best = from;
  let bestMag = -1;
  for (let i = 0; i < count; i++) {
    const f = from + i * step;
    const m = magnitude(xw, sampleRate, f);
    if (m > bestMag) {
      bestMag = m;
      best = f;
    }
  }
  return best;
}

// Dominant frequency per non-overlapping 0.1 s window of a step, after the edges are trimmed:
// [{t: window start in seconds from the take's start, hz}]. Hann window, coarse search 900..1100 Hz in
// 4 Hz steps, then 0.25 Hz steps within 4 Hz of the best (as in check-level).
export function windowFrequencies(samples, sampleRate) {
  const edge = Math.floor(FIXTURE_EDGE_S * sampleRate);
  const n = Math.floor(FIXTURE_FREQ_WINDOW_S * sampleRate);
  const end = samples.length - edge;
  const hann = new Float64Array(n);
  for (let k = 0; k < n; k++) hann[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1));
  const out = [];
  const xw = new Float64Array(n);
  for (let start = edge; start + n <= end; start += n) {
    for (let k = 0; k < n; k++) xw[k] = samples[start + k] * hann[k];
    const coarse = argmaxFreq(xw, sampleRate, FREQ_COARSE.from, (FREQ_COARSE.to - FREQ_COARSE.from) / FREQ_COARSE.step + 1, FREQ_COARSE.step);
    const hz = argmaxFreq(xw, sampleRate, coarse - FREQ_FINE.half, (2 * FREQ_FINE.half) / FREQ_FINE.step + 1, FREQ_FINE.step);
    out.push({ t: start / sampleRate, hz });
  }
  return out;
}

// steps: Int16Array per step (whole recording, steady tone). Each step's level is that of the tone at
// FIXTURE_HZ, taken without the first and last FIXTURE_EDGE_S, so room noise does not count; each step
// is compared with the step before it, as `mpm kit check-level` does. A step fails when it is clipped
// (whole-take peak), silent or without the tone: the step arithmetic means nothing for any of them.
export function evaluateFixture(steps, sampleRate, nominalDb = FIXTURE_STEPS_DB, tolerance = FIXTURE_TOLERANCE_DB) {
  const edge = Math.floor(FIXTURE_EDGE_S * sampleRate); // as int() in check-level
  const stretch = steps.map((x) => x.subarray(edge, Math.max(edge, x.length - edge)));
  const tone = stretch.map((x) => toneDbfs(x, sampleRate, FIXTURE_HZ));
  return tone.map((t, i) => {
    const measuredDiff = i === 0 ? 0 : t - tone[i - 1];
    const nominalDiff = i === 0 ? 0 : nominalDb[i] - nominalDb[i - 1];
    const error = measuredDiff - nominalDiff;
    const peak = peakDbfs(steps[i]);
    const rms = rmsDbfs(stretch[i]);
    const clipped = peak > CLIP_DBFS;
    const noSignal = rms <= FLOOR_DBFS + 1; // as is_silent in check-level: a tone at the wrong speed has little at 1000 Hz but is not silent
    const silent = noSignal || t <= FIXTURE_TONE_MIN_DBFS;
    const windows = noSignal ? [] : windowFrequencies(steps[i], sampleRate);
    const off = windows.find((w) => Math.abs(w.hz - FIXTURE_HZ) > FIXTURE_FREQ_TOLERANCE * FIXTURE_HZ);
    const freqReason = off ? `tone at ${off.hz.toFixed(1)} Hz, not ${FIXTURE_HZ} Hz, from ${off.t.toFixed(2)} s (the browser recorded at the wrong speed)` : "";
    return { step: i + 1, windows, freqReason, toneDbfs: t, tonePeakDbfs: t + SINE_PEAK_OVER_RMS_DB, rmsDbfs: rms, peakDbfs: peak, measuredDiff, nominalDiff, error, clipped, silent, pass: Math.abs(error) <= tolerance && !clipped && !silent && !off };
  });
}

// Step 1's tone should peak near the target (a sine peaks 3 dB above its RMS); outside the band is a
// warning, not a failure.
export function step1OutsideTarget(evals) {
  return evals[0].tonePeakDbfs < FIXTURE_TARGET_LOW_DBFS || evals[0].tonePeakDbfs > FIXTURE_TARGET_HIGH_DBFS;
}
