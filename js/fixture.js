// Tone-generator fixture maths (PLAN P1 acceptance). Pure functions, no DOM.
import { rmsDbfs, toneDbfs, peakDbfs, fmtDb, CLIP_DBFS, FLOOR_DBFS } from "./levels.js";

export const FIXTURE_STEPS_DB = [0, -6, -12];
export const FIXTURE_TOLERANCE_DB = 1;
export const FIXTURE_SECONDS = 3;
export const FIXTURE_HZ = 1000;
// The same numbers as EDGE_S, TONE_MIN_DBFS, TARGET_*_DBFS and LAPTOP_TARGET_*_DBFS in src/mpm/kit/export.py (a test pins them).
export const FIXTURE_EDGE_S = 0.25; // trimmed from each end of a step before its level is measured
export const FIXTURE_TONE_MIN_DBFS = -60; // a tone below this is not there (noise in the 1 kHz bin sits at about -70)
export const FIXTURE_TARGET_DBFS = -12; // where step 1's peak should sit (a phone)
export const FIXTURE_TARGET_LOW_DBFS = -15;
export const FIXTURE_TARGET_HIGH_DBFS = -9;
// PROVISIONAL (it rests on two runs, 2026-11-28, one per volume; the owner's one level test on the built-in
// microphone after the publish checks it). A laptop's built-in microphone has no input level to set, so the system volume sets it. Two runs of
// 2026-11-28 bound the aim: step 1's tone at -20.6 dBFS (peak -17.6) gave steps of 2.70 and 3.52 dB
// (compressed), and at -48.9 (peak -45.9) exact steps but step 3 at -60.85, under FIXTURE_TONE_MIN_DBFS.
// The band for the peak is between them: step 3 is about 6 dB above the minimum at the low edge.
export const FIXTURE_LAPTOP_TARGET_DBFS = -33;
export const FIXTURE_LAPTOP_TARGET_LOW_DBFS = -39;
export const FIXTURE_LAPTOP_TARGET_HIGH_DBFS = -27;
// Frequency check: WebKit can record 5.26 % sharp for a while after the microphone opens, which a level
// check does not see. The same maths as check-level in src/mpm/kit/export.py; a parity test compares the windows.
export const FIXTURE_FREQ_TOLERANCE = 0.005; // a window fails when it is more than 0.5 % (5 Hz) off 1000 Hz
export const FIXTURE_FREQ_WINDOW_S = 0.1;
export const FIXTURE_STEADY_HZ = 2; // windows within this spread are one steady tone (noise scatters over 900 to 1100 Hz)
const FREQ_COARSE = { from: 900, to: 1100, step: 4 };
const FREQ_FINE = { half: 4, step: 0.25 };
const SINE_PEAK_OVER_RMS_DB = 20 * Math.log10(Math.SQRT2);

// The aim for step 1's peak by device kind ("laptop" or "phone"; anything else gets the phone's).
export function fixtureAim(deviceKind) {
  return deviceKind === "laptop"
    ? { target: FIXTURE_LAPTOP_TARGET_DBFS, low: FIXTURE_LAPTOP_TARGET_LOW_DBFS, high: FIXTURE_LAPTOP_TARGET_HIGH_DBFS }
    : { target: FIXTURE_TARGET_DBFS, low: FIXTURE_TARGET_LOW_DBFS, high: FIXTURE_TARGET_HIGH_DBFS };
}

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

// True when the windows are one steady tone more than FIXTURE_FREQ_TOLERANCE away from FIXTURE_HZ.
function steadyOffTone(windows) {
  if (windows.length < 3) return false;
  const hz = windows.map((w) => w.hz);
  const spread = Math.max(...hz) - Math.min(...hz);
  const median = [...hz].sort((a, b) => a - b)[Math.floor(hz.length / 2)];
  return spread <= FIXTURE_STEADY_HZ && Math.abs(median - FIXTURE_HZ) > FIXTURE_FREQ_TOLERANCE * FIXTURE_HZ;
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
    const windows = noSignal ? [] : windowFrequencies(steps[i], sampleRate);
    // A tone at or under the floor is "too quiet", unless its windows hold one steady tone away from 1000 Hz: that
    // is a tone at the wrong speed (its level at 1000 Hz is low because it is not there), and is reported as such.
    const steadyOff = steadyOffTone(windows);
    const tooQuiet = t <= FIXTURE_TONE_MIN_DBFS && !steadyOff; // no tone to measure: the step arithmetic means nothing
    const silent = noSignal || t <= FIXTURE_TONE_MIN_DBFS;
    const off = tooQuiet ? undefined : windows.find((w) => Math.abs(w.hz - FIXTURE_HZ) > FIXTURE_FREQ_TOLERANCE * FIXTURE_HZ);
    const freqReason = off ? `tone at ${off.hz.toFixed(1)} Hz, not ${FIXTURE_HZ} Hz, from ${off.t.toFixed(2)} s (the browser recorded at the wrong speed)` : "";
    return { step: i + 1, windows, freqReason, toneDbfs: t, tonePeakDbfs: t + SINE_PEAK_OVER_RMS_DB, rmsDbfs: rms, peakDbfs: peak, measuredDiff, nominalDiff, error, clipped, silent, tooQuiet, pass: Math.abs(error) <= tolerance && !clipped && !silent && !off };
  });
}

// Step 1's tone should peak near the target (a sine peaks 3 dB above its RMS); outside the band is a
// warning, not a failure.
export function step1OutsideTarget(evals, deviceKind = "phone") {
  const { low, high } = fixtureAim(deviceKind);
  return evals[0].tonePeakDbfs < low || evals[0].tonePeakDbfs > high;
}

// The verdict line under the three steps: {verdict, ok}. One reason per failure, most basic first: a tone
// too quiet to measure (nothing else can be judged from a signal under the floor, so the other reasons
// are not given), a clipped step, a tone at the wrong speed, then steps not 6 dB apart.
// check-level (src/mpm/kit/export.py) gives the same reasons.
export function fixtureVerdict(evals, deviceKind) {
  const aim = fixtureAim(deviceKind);
  const aimText = `${aim.low} to ${aim.high} dBFS`;
  const clipped = evals.filter((e) => e.clipped).map((e) => e.step);
  const wrongSpeed = evals.find((e) => e.freqReason);
  const quiet = evals.find((e) => e.tooQuiet);
  if (quiet) {
    return { ok: false, verdict: `FAIL: the signal is too quiet: step ${quiet.step}'s tone is ${fmtDb(quiet.toneDbfs, 2)} dBFS, at or under the ${FIXTURE_TONE_MIN_DBFS} dBFS the page can measure, so the steps cannot be compared (this is not a sign that the steps are uneven). Raise the system volume until the meter peak of step 1 sits at the ${aim.target} dBFS tick (${aimText}), check that the tone is audible, then run again.` };
  }
  if (clipped.length) {
    return { ok: false, verdict: `FAIL: step ${clipped.join(" and ")} clipped (the peak reached the top of the meter), so the steps cannot be compared. Lower the system volume or drag the slider left until the peak sits at the ${aim.target} dBFS tick, then run again.` };
  }
  if (wrongSpeed) {
    return { ok: false, verdict: `FAIL: step ${wrongSpeed.step}: ${wrongSpeed.freqReason}. Do not use this browser session for recording. Reload the page, wait for the countdown, and run again.` };
  }
  if (evals.every((e) => e.pass)) {
    let verdict = `PASS: the steps differ as expected, within ${FIXTURE_TOLERANCE_DB} dB. No automatic gain control seen.`;
    if (step1OutsideTarget(evals, deviceKind)) verdict += ` Note: step 1's tone peaked at ${fmtDb(evals[0].tonePeakDbfs, 1)} dBFS, outside the aim of ${aimText}; a run on the aim is better evidence.`;
    return { ok: true, verdict };
  }
  return { ok: false, verdict: `FAIL: the steps are not ${Math.abs(FIXTURE_STEPS_DB[1] - FIXTURE_STEPS_DB[0])} dB apart: at least one step is more than ${FIXTURE_TOLERANCE_DB} dB from nominal. Set the level to the aim (${aimText}) and run again; if it still fails the browser or the speaker is adjusting the level.` };
}
