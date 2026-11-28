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
const SINE_PEAK_OVER_RMS_DB = 20 * Math.log10(Math.SQRT2);

// Gain for a step, relative to the user-set base gain.
export function stepGain(baseGain, db) {
  return baseGain * Math.pow(10, db / 20);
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
    const silent = rms <= FLOOR_DBFS + 1 || t <= FIXTURE_TONE_MIN_DBFS;
    return { step: i + 1, toneDbfs: t, tonePeakDbfs: t + SINE_PEAK_OVER_RMS_DB, rmsDbfs: rms, peakDbfs: peak, measuredDiff, nominalDiff, error, clipped, silent, pass: Math.abs(error) <= tolerance && !clipped && !silent };
  });
}

// Step 1's tone should peak near the target (a sine peaks 3 dB above its RMS); outside the band is a
// warning, not a failure.
export function step1OutsideTarget(evals) {
  return evals[0].tonePeakDbfs < FIXTURE_TARGET_LOW_DBFS || evals[0].tonePeakDbfs > FIXTURE_TARGET_HIGH_DBFS;
}
