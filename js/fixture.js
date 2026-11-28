// Tone-generator fixture maths (PLAN P1 acceptance). Pure functions, no DOM.
import { rmsDbfs, peakDbfs, CLIP_DBFS, FLOOR_DBFS } from "./levels.js";

export const FIXTURE_STEPS_DB = [0, -6, -12];
export const FIXTURE_TOLERANCE_DB = 1;
export const FIXTURE_SECONDS = 3;
export const FIXTURE_HZ = 1000;
// The same numbers as EDGE_S, TARGET_LOW_DBFS and TARGET_HIGH_DBFS in src/mpm/kit/export.py (a test pins them).
export const FIXTURE_EDGE_S = 0.25; // trimmed from each end of a step before its RMS
export const FIXTURE_TARGET_DBFS = -12; // where step 1's peak should sit
export const FIXTURE_TARGET_LOW_DBFS = -15;
export const FIXTURE_TARGET_HIGH_DBFS = -9;

// Gain for a step, relative to the user-set base gain.
export function stepGain(baseGain, db) {
  return baseGain * Math.pow(10, db / 20);
}

// steps: Int16Array per step (whole recording, steady tone). The RMS is taken without the first and
// last FIXTURE_EDGE_S; each step is compared with the step before it, as `mpm kit check-level` does.
// A step fails when it is clipped or silent: the step arithmetic means nothing for either.
export function evaluateFixture(steps, sampleRate, nominalDb = FIXTURE_STEPS_DB, tolerance = FIXTURE_TOLERANCE_DB) {
  const edge = Math.round(FIXTURE_EDGE_S * sampleRate);
  const rms = steps.map((x) => rmsDbfs(x.subarray(edge, Math.max(edge, x.length - edge))));
  return rms.map((r, i) => {
    const measuredDiff = i === 0 ? 0 : r - rms[i - 1];
    const nominalDiff = i === 0 ? 0 : nominalDb[i] - nominalDb[i - 1];
    const error = measuredDiff - nominalDiff;
    const peak = peakDbfs(steps[i]);
    const clipped = peak > CLIP_DBFS;
    const silent = r <= FLOOR_DBFS + 1;
    return { step: i + 1, rmsDbfs: r, peakDbfs: peak, measuredDiff, nominalDiff, error, clipped, silent, pass: Math.abs(error) <= tolerance && !clipped && !silent };
  });
}

// Step 1 should sit near the target; outside the band is a warning, not a failure.
export function step1OutsideTarget(evals) {
  return evals[0].peakDbfs < FIXTURE_TARGET_LOW_DBFS || evals[0].peakDbfs > FIXTURE_TARGET_HIGH_DBFS;
}
